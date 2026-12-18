import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  withAuthenticatedDatabase: vi.fn(),
}));

vi.mock("@/lib/db/scoped", () => ({
  withAuthenticatedDatabase: mocks.withAuthenticatedDatabase,
}));

import { reconcilePendingEvidence } from "./reconcile";

const userId = "d22a6817-5a89-42a8-88ca-c281db8cf58e";
const evidenceId = "a59d1f7e-fac1-4a50-b54a-19dfb8e2b307";
const bytes = new TextEncoder().encode("hello");

const candidate = {
  id: evidenceId,
  submissionId: "b59d1f7e-fac1-4a50-b54a-19dfb8e2b308",
  storagePath: "workspace/task/user/evidence",
  mimeType: "text/plain",
  fileSize: bytes.byteLength,
  sha256: createHash("sha256").update(bytes).digest("hex"),
  reconciliationAttempts: 0,
  expiredUploadLease: false,
};

let queries: Array<{ sql: string; values: unknown[] }>;
let tx: {
  $executeRaw: ReturnType<typeof vi.fn>;
  $queryRaw: ReturnType<typeof vi.fn>;
  submission: { findFirst: ReturnType<typeof vi.fn> };
  auditEvent: { create: ReturnType<typeof vi.fn> };
};
let finalizedRows: Array<{ id: string; submissionId: string }>;
let exhaustedRows: Array<{
  id: string;
  submissionId: string;
  lastReconciliationError: string | null;
}>;
let recoveredRows: Array<{ id: string; submissionId: string }>;
let candidateRows: Array<typeof candidate>;
let claimedAttempts: number;

beforeEach(() => {
  vi.resetAllMocks();
  queries = [];
  finalizedRows = [{ id: evidenceId, submissionId: candidate.submissionId }];
  exhaustedRows = [];
  recoveredRows = [];
  candidateRows = [candidate];
  claimedAttempts = 1;

  tx = {
    $executeRaw: vi.fn().mockResolvedValue(0),
    submission: {
      findFirst: vi.fn().mockResolvedValue({
        taskId: "c59d1f7e-fac1-4a50-b54a-19dfb8e2b309",
        task: { workspaceId: "d59d1f7e-fac1-4a50-b54a-19dfb8e310" },
      }),
    },
    auditEvent: { create: vi.fn().mockResolvedValue({ id: "audit-id" }) },
    $queryRaw: vi.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
      const sql = strings.join("?");
      queries.push({ sql, values });

      if (sql.includes("WITH exhausted AS")) {
        return exhaustedRows;
      }
      if (sql.includes("WITH abandoned AS")) {
        return recoveredRows;
      }
      if (sql.includes('SELECT "id", "submissionId", "storagePath"')) {
        return candidateRows;
      }
      if (sql.includes('SET "reconciliationLeaseToken" = ?::uuid')) {
        return [{ reconciliationAttempts: claimedAttempts }];
      }
      if (sql.includes('RETURNING "uploadStatus"')) {
        return [{ uploadStatus: values[0], submissionId: candidate.submissionId }];
      }
      if (sql.includes("SET \"uploadStatus\" = 'STORED'")) {
        return finalizedRows;
      }
      return [];
    }),
  };

  mocks.withAuthenticatedDatabase.mockImplementation(
    async (_id: string, operation: (transaction: typeof tx) => Promise<unknown>) =>
      operation(tx),
  );
});

describe("reconcilePendingEvidence", () => {
  it("claims a bounded batch with PostgreSQL time and finalizes only its active lease", async () => {
    const result = await reconcilePendingEvidence(
      userId,
      async () => ({ kind: "found", bytes }),
    );

    expect(result).toEqual({
      reconciled: 1,
      failed: 0,
      recovered: 0,
      transientErrors: 0,
    });

    const candidateQuery = queries.find(({ sql }) =>
      sql.includes('SELECT "id", "submissionId", "storagePath"'),
    );
    const claimQuery = queries.find(({ sql }) =>
      sql.includes('SET "reconciliationLeaseToken" = ?::uuid'),
    );
    const finalizationQuery = queries.find(({ sql }) =>
      sql.includes("SET \"uploadStatus\" = 'STORED'"),
    );

    expect(candidateQuery?.sql).toContain("FOR UPDATE SKIP LOCKED");
    expect(candidateQuery?.sql).toContain('"uploadLeaseExpiresAt" IS NULL');
    expect(candidateQuery?.sql).toContain(
      '"uploadLeaseExpiresAt" <= timezone',
    );
    expect(claimQuery?.sql).toContain("clock_timestamp()");
    expect(claimQuery?.sql).toContain('"uploadLeaseToken" = NULL');
    expect(finalizationQuery?.sql).toContain('"reconciliationLeaseToken" = ?::uuid');
    expect(finalizationQuery?.sql).toContain(
      '"reconciliationLeaseExpiresAt" > timezone',
    );
    expect(finalizationQuery?.sql).toContain('"extractedText" = ?');
    expect(tx.auditEvent.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ eventType: "EVIDENCE_RECONCILED" }),
      }),
    );
  });

  it("marks integrity failures terminal instead of retrying corrupted evidence", async () => {
    const result = await reconcilePendingEvidence(userId, async () => ({
      kind: "found",
      bytes: new TextEncoder().encode("jello"),
    }));

    expect(result).toEqual({
      reconciled: 0,
      failed: 1,
      recovered: 0,
      transientErrors: 0,
    });

    const failureQuery = queries.find(({ sql }) =>
      sql.includes('RETURNING "uploadStatus"'),
    );
    expect(failureQuery?.values[0]).toBe("FAILED");
    expect(failureQuery?.values[3]).toBe("HASH_MISMATCH");
    expect(failureQuery?.sql).toContain("clock_timestamp()");
    expect(tx.auditEvent.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          eventType: "EVIDENCE_RECONCILIATION_FAILED",
        }),
      }),
    );
  });

  it("terminalizes signature-valid files that fail structural decoding", async () => {
    const pngHeader = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ]);
    candidateRows = [{
      ...candidate,
      mimeType: "image/png",
      fileSize: pngHeader.byteLength,
      sha256: createHash("sha256").update(pngHeader).digest("hex"),
    }];

    await expect(
      reconcilePendingEvidence(userId, async () => ({
        kind: "found",
        bytes: pngHeader,
      })),
    ).resolves.toMatchObject({ failed: 1, reconciled: 0 });

    expect(
      queries.find(({ sql }) => sql.includes('RETURNING "uploadStatus"'))
        ?.values[3],
    ).toBe("INVALID_STRUCTURE");
  });

  it("backs off transient Storage failures and eventually terminalizes them", async () => {
    const result = await reconcilePendingEvidence(userId, async () => ({
      kind: "missing",
    }));

    expect(result).toEqual({
      reconciled: 0,
      failed: 0,
      recovered: 0,
      transientErrors: 1,
    });

    const failureQuery = queries.find(({ sql }) =>
      sql.includes('RETURNING "uploadStatus"'),
    );
    expect(failureQuery?.values[0]).toBe("PENDING");
    expect(failureQuery?.values).toContain("OBJECT_MISSING");
    expect(failureQuery?.sql).toContain("INTERVAL '1 second'");
  });

  it("terminalizes oversized downloaded objects without copying their bytes", async () => {
    await expect(
      reconcilePendingEvidence(userId, async () => ({ kind: "too-large" })),
    ).resolves.toMatchObject({ failed: 1, transientErrors: 0 });

    expect(
      queries.find(({ sql }) => sql.includes('RETURNING "uploadStatus"'))
        ?.values[3],
    ).toBe("FILE_SIZE_LIMIT");
  });

  it("keeps exhausted attempt status, reason, and audit metadata consistent", async () => {
    claimedAttempts = 5;

    await expect(
      reconcilePendingEvidence(userId, async () => ({ kind: "missing" })),
    ).resolves.toMatchObject({
      failed: 1,
      transientErrors: 0,
    });

    const failureQuery = queries.find(({ sql }) =>
      sql.includes('RETURNING "uploadStatus"'),
    );
    expect(failureQuery?.values[0]).toBe("FAILED");
    expect(failureQuery?.values[3]).toBe(
      "RETRY_EXHAUSTED:OBJECT_MISSING",
    );
    expect(tx.auditEvent.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          eventType: "EVIDENCE_RECONCILIATION_FAILED",
          metadata: expect.objectContaining({
            errorCategory: "RETRY_EXHAUSTED",
            errorCode: "OBJECT_MISSING",
          }),
        }),
      }),
    );
  });

  it("does not count or overwrite an item after its lease becomes stale", async () => {
    finalizedRows = [];

    const result = await reconcilePendingEvidence(
      userId,
      async () => ({ kind: "found", bytes }),
    );

    expect(result).toEqual({
      reconciled: 0,
      failed: 0,
      recovered: 0,
      transientErrors: 0,
    });
    expect(
      queries.find(({ sql }) => sql.includes("SET \"uploadStatus\" = 'STORED'"))
        ?.sql,
    ).toContain('"reconciliationLeaseToken" = ?::uuid');
  });

  it("rejects multi-item claims so processing cannot queue behind earlier leases", async () => {
    await expect(
      reconcilePendingEvidence(userId, async () => ({ kind: "missing" }), 2),
    ).rejects.toThrow("INVALID_RECONCILIATION_LIMIT");
    expect(mocks.withAuthenticatedDatabase).not.toHaveBeenCalled();
  });

  it("counts exhausted rows actually terminalized by the sweep", async () => {
    exhaustedRows = [{
      id: evidenceId,
      submissionId: candidate.submissionId,
      lastReconciliationError: "RETRY_EXHAUSTED:WORKER_LEASE_EXPIRED",
    }];
    candidateRows = [];

    await expect(
      reconcilePendingEvidence(userId, async () => ({ kind: "missing" })),
    ).resolves.toEqual({
      reconciled: 0,
      failed: 1,
      recovered: 0,
      transientErrors: 0,
    });

    expect(tx.auditEvent.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          eventType: "EVIDENCE_RECONCILIATION_FAILED",
          metadata: expect.objectContaining({
            errorCategory: "RETRY_EXHAUSTED",
            errorCode: "WORKER_LEASE_EXPIRED",
          }),
        }),
      }),
    );
  });

  it("records and counts recovery of an expired reconciliation worker lease", async () => {
    recoveredRows = [{ id: evidenceId, submissionId: candidate.submissionId }];
    candidateRows = [];

    await expect(
      reconcilePendingEvidence(userId, async () => ({ kind: "missing" })),
    ).resolves.toEqual({
      reconciled: 0,
      failed: 0,
      recovered: 1,
      transientErrors: 0,
    });

    const recoveryQuery = queries.find(({ sql }) => sql.includes("WITH abandoned AS"));
    expect(recoveryQuery?.sql).toContain("FOR UPDATE SKIP LOCKED");
    expect(recoveryQuery?.sql).toContain(
      `"lastReconciliationError" = 'WORKER_LEASE_EXPIRED'`,
    );
    expect(tx.auditEvent.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          eventType: "EVIDENCE_RECONCILIATION_RECOVERED",
          metadata: expect.objectContaining({
            errorCategory: "WORKER_LEASE_EXPIRED",
          }),
        }),
      }),
    );
  });

  it("audits and counts an expired upload lease recovered by reconciliation", async () => {
    candidateRows = [{ ...candidate, expiredUploadLease: true }];

    await expect(
      reconcilePendingEvidence(userId, async () => ({ kind: "missing" })),
    ).resolves.toMatchObject({
      recovered: 1,
      transientErrors: 1,
    });

    expect(tx.auditEvent.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          eventType: "EVIDENCE_UPLOAD_RECOVERED",
          metadata: expect.objectContaining({
            errorCategory: "UPLOAD_LEASE_EXPIRED",
          }),
        }),
      }),
    );
  });
});
