
import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getAuthenticatedUser: vi.fn(),
  getWorkspaceForUser: vi.fn(),
  withAuthenticatedDatabase: vi.fn(),
  hasTrustedOrigin: vi.fn(),
  createSupabaseServerClient: vi.fn(),
  storageFrom: vi.fn(),
  storageDownload: vi.fn(),
  selectProvider: vi.fn(),
  createProvider: vi.fn(),
  providerAssess: vi.fn(),
}));
vi.mock("@/src/lib/ai/verification", () => ({
  AiProviderError: class AiProviderError extends Error {},
  readProviderConfig: vi.fn(),
}));

vi.mock("@/src/lib/ai/provider", () => ({
  createProvider: mocks.createProvider,
}));

vi.mock("@/lib/verification/constrain-assessment", () => ({
  constrainAssessment: vi.fn(),
}));
vi.mock("@/lib/auth/current-user", () => ({
  getAuthenticatedUser: mocks.getAuthenticatedUser,
}));

vi.mock("@/lib/auth/workspace-access", () => ({
  getWorkspaceForUser: mocks.getWorkspaceForUser,
}));

vi.mock("@/lib/db/scoped", () => ({
  withAuthenticatedDatabase: mocks.withAuthenticatedDatabase,
}));

vi.mock("@/lib/http/request", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/http/request")>();
  return {
    ...actual,
    hasTrustedOrigin: mocks.hasTrustedOrigin,
  };
});

vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: mocks.createSupabaseServerClient,
}));

vi.mock("@/src/lib/ai/config", () => ({
  selectProvider: mocks.selectProvider,
}));

import { POST } from "@/app/api/submissions/[submissionId]/verify/route";
import { createVerificationRequestHash } from "@/lib/verification/idempotency";

const userId = "d22a6817-5a89-42a8-88ca-c281db8cf58e";
const taskId = "a59d1f7e-fac1-4a50-b54a-19dfb8e2b307";
const workspaceId = "b59d1f7e-fac1-4a50-b54a-19dfb8e2b308";
const submissionId = "c59d1f7e-fac1-4a50-b54a-19dfb8e2b309";
const evidenceId = "d59d1f7e-fac1-4a50-b54a-19dfb8e2b310";

const user = {
  id: userId,
  email: "verifier@example.com",
};

const criterion = {
  id: "e59d1f7e-fac1-4a50-b54a-19dfb8e2b311",
  title: "Evidence requirement",
  required: true,
};

const evidence = {
  id: evidenceId,
  uploadStatus: "STORED",
  mimeType: "text/plain",
  storagePath: `${workspaceId}/${taskId}/${userId}/evidence.txt`,
  fileSize: 5,
  sha256: null as string | null,
  extractionStatus: "COMPLETED",
  extractedText: "hello" as string | null,
};

const tx = {
  $queryRaw: vi.fn(),
  task: {
    findUnique: vi.fn(),
  },
  submission: {
    findFirst: vi.fn(),
  },
  acceptanceCriterion: {
    findMany: vi.fn(),
  },
  verificationRun: {
    findFirst: vi.fn(),
  },
};

function makeRequest(options: { idempotencyKey?: string | null } = {}) {
  const headers = new Headers({
    "content-type": "application/json",
    origin: "http://localhost",
  });
  if (options.idempotencyKey !== null) {
    headers.set(
      "Idempotency-Key",
      options.idempotencyKey ?? "a59d1f7e-fac1-4a50-b54a-19dfb8e2b312",
    );
  }

  return new Request(
    `http://localhost/api/submissions/${submissionId}/verify`,
    {
      method: "POST",
      headers,
      body: JSON.stringify({}),
    },
  );
}

async function callPost() {
  return POST(makeRequest(), {
    params: Promise.resolve({ submissionId }),
  });
}

function makeEvidence(overrides: Partial<typeof evidence> = {}) {
  return {
    ...evidence,
    ...overrides,
  };
}

beforeEach(() => {
  vi.resetAllMocks();

  vi.stubEnv("SUPABASE_STORAGE_BUCKET", "proofpilot-evidence");

  mocks.hasTrustedOrigin.mockReturnValue(true);
  mocks.getAuthenticatedUser.mockResolvedValue(user);

  mocks.getWorkspaceForUser.mockResolvedValue({
    workspaceId,
    role: "OWNER",
  });

  mocks.selectProvider.mockReturnValue({
    id: "test-provider",
    ready: true,
    model: "test-model",
    mode: "hosted",
    hosted: false,
  });

  mocks.withAuthenticatedDatabase.mockImplementation(
    async (
      _userId: string,
      operation: (transaction: never) => Promise<unknown>,
    ) => operation(tx as never),
  );

  tx.submission.findFirst.mockResolvedValue({
    id: submissionId,
    taskId,
    criteriaRevision: 1,
    task: {
      id: taskId,
      workspaceId,
      status: "SUBMITTED",
      currentRevision: 1,
      archivedAt: null,
    },
    evidence: [makeEvidence()],
  });

  tx.task.findUnique.mockResolvedValue({
    status: "SUBMITTED",
    currentRevision: 1,
    workspaceId,
    archivedAt: null,
  });
  tx.acceptanceCriterion.findMany.mockResolvedValue([criterion]);
  tx.verificationRun.findFirst.mockResolvedValue(null);
  tx.$queryRaw.mockResolvedValue([{ active: true }]);

  mocks.storageFrom.mockReturnValue({
    download: mocks.storageDownload,
  });

  mocks.createSupabaseServerClient.mockResolvedValue({
    storage: {
      from: mocks.storageFrom,
    },
  });

  // Deliberately fail after the extraction gate.
  // Reaching this call proves the evidence passed that gate.
  mocks.storageDownload.mockResolvedValue({
    data: null,
    error: new Error("Test download stopped intentionally"),
  });
  mocks.createProvider.mockReturnValue({
    assess: mocks.providerAssess,
  });
});

describe("POST /api/submissions/[submissionId]/verify evidence extraction", () => {
  it("requires a valid idempotency key before database or Storage work", async () => {
    const response = await POST(makeRequest({ idempotencyKey: null }), {
      params: Promise.resolve({ submissionId }),
    });

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      error: "IDEMPOTENCY_KEY_REQUIRED",
    });
    expect(mocks.withAuthenticatedDatabase).not.toHaveBeenCalled();
    expect(mocks.storageDownload).not.toHaveBeenCalled();
  });

  it("replays an identical request without downloading evidence again", async () => {
    const requestHash = createVerificationRequestHash({
      requesterUserId: userId,
      submissionId,
      criteriaRevision: 1,
      evidence: [{ id: evidenceId, sha256: null }],
      provider: "test-provider",
      model: "test-model",
      mode: "hosted",
      hostedDisclosureAccepted: false,
    });

    tx.verificationRun.findFirst.mockResolvedValue({
      id: "verification-run-id",
      requestHash,
      status: "COMPLETED",
      errorCode: null,
      results: [],
    });

    const response = await callPost();

    expect(response.status).toBe(200);
    expect((await response.json()).replayed).toBe(true);
    expect(mocks.storageDownload).not.toHaveBeenCalled();
    expect(tx.$queryRaw).not.toHaveBeenCalled();
  });

  it("returns a database-timed 429 before creating a new run at the limit", async () => {
    const bytes = new TextEncoder().encode("hello");
    tx.submission.findFirst.mockResolvedValue({
      id: submissionId,
      taskId,
      criteriaRevision: 1,
      task: {
        id: taskId,
        workspaceId,
        status: "SUBMITTED",
        currentRevision: 1,
        archivedAt: null,
      },
      evidence: [
        makeEvidence({
          sha256: createHash("sha256").update(bytes).digest("hex"),
        }),
      ],
    });
    mocks.storageDownload.mockResolvedValue({
      data: new Blob([bytes], { type: "text/plain" }),
      error: null,
    });
    tx.$queryRaw.mockImplementation(
      async (strings: TemplateStringsArray) => {
        const sql = strings.join("");
        if (sql.includes('SELECT t."id"')) return [{ id: taskId }];
        if (sql.includes('FROM public."User"')) return [{ id: userId }];
        if (sql.includes("COUNT(*)::INTEGER")) {
          return [{ attemptCount: 10, retryAfterSeconds: 37 }];
        }
        return [];
      },
    );

    const response = await callPost();

    expect(response.status).toBe(429);
    expect(response.headers.get("Retry-After")).toBe("37");
    expect(await response.json()).toEqual({
      error: "VERIFICATION_RATE_LIMITED",
      retryAfterSeconds: 37,
    });
    expect(mocks.providerAssess).not.toHaveBeenCalled();
  });

  it("replays a FAILED run as failed without restarting it", async () => {
    const requestHash = createVerificationRequestHash({
      requesterUserId: userId,
      submissionId,
      criteriaRevision: 1,
      evidence: [{ id: evidenceId, sha256: null }],
      provider: "test-provider",
      model: "test-model",
      mode: "hosted",
      hostedDisclosureAccepted: false,
    });

    tx.verificationRun.findFirst.mockResolvedValue({
      id: "verification-run-id",
      requestHash,
      status: "FAILED",
      errorCode: "QUOTA_EXHAUSTED",
      results: [],
    });

    const response = await callPost();

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      replayed: true,
      error: "QUOTA_EXHAUSTED",
      run: { status: "FAILED" },
    });
    expect(mocks.storageDownload).not.toHaveBeenCalled();
    expect(mocks.providerAssess).not.toHaveBeenCalled();
  });

  it.each(["RUNNING", "QUEUED"])(
    "returns an in-progress response for an active same-key %s run",
    async (status) => {
    const requestHash = createVerificationRequestHash({
      requesterUserId: userId,
      submissionId,
      criteriaRevision: 1,
      evidence: [{ id: evidenceId, sha256: null }],
      provider: "test-provider",
      model: "test-model",
      mode: "hosted",
      hostedDisclosureAccepted: false,
    });
    tx.verificationRun.findFirst.mockResolvedValue({
      id: "verification-run-id",
      requestHash,
      status,
      errorCode: null,
      results: [],
    });

    const response = await callPost();

    expect(response.status).toBe(202);
    expect(await response.json()).toMatchObject({
      error: "VERIFICATION_IN_PROGRESS",
      processing: true,
    });
    expect(mocks.storageDownload).not.toHaveBeenCalled();
    },
  );

  it("rejects reuse of a verification key for materially different input", async () => {
    tx.verificationRun.findFirst.mockResolvedValue({
      id: "verification-run-id",
      requestHash: "0".repeat(64),
      status: "COMPLETED",
      errorCode: null,
      results: [],
    });

    const response = await callPost();

    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({
      error: "IDEMPOTENCY_KEY_REUSED",
    });
    expect(mocks.storageDownload).not.toHaveBeenCalled();
  });

  it.each([
    {
      name: "FAILED extraction with non-empty text",
      extractionStatus: "FAILED",
      extractedText: "some extracted text",
    },
    {
      name: "UNAVAILABLE extraction with non-empty text",
      extractionStatus: "UNAVAILABLE",
      extractedText: "some extracted text",
    },
    {
      name: "PENDING extraction with non-empty text",
      extractionStatus: "PENDING",
      extractedText: "some extracted text",
    },
    {
      name: "COMPLETED extraction with empty text",
      extractionStatus: "COMPLETED",
      extractedText: "",
    },
    {
      name: "COMPLETED extraction with whitespace-only text",
      extractionStatus: "COMPLETED",
      extractedText: "   \n\t  ",
    },
  ])("rejects $name", async ({ extractionStatus, extractedText }) => {
    tx.submission.findFirst.mockResolvedValue({
      id: submissionId,
      taskId,
      criteriaRevision: 1,
      task: {
        id: taskId,
        workspaceId,
        status: "SUBMITTED",
        currentRevision: 1,
        archivedAt: null,
      },
      evidence: [
        makeEvidence({
          extractionStatus,
          extractedText,
        }),
      ],
    });

    const response = await callPost();

    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({
      error: "EVIDENCE_NOT_EXTRACTED",
      analysis: "UNSUPPORTED",
    });

    expect(mocks.storageDownload).not.toHaveBeenCalled();
  });

  it("allows completed text extraction with non-empty text through the extraction gate", async () => {
    const response = await callPost();

    expect(mocks.storageDownload).toHaveBeenCalledTimes(1);
    expect(mocks.storageFrom).toHaveBeenCalledWith(
      "proofpilot-evidence",
    );

    // The intentional Storage failure occurs after the extraction gate.
    expect(response.status).not.toBe(409);
  });

  it("rejects oversized stored evidence before downloading it", async () => {
    tx.submission.findFirst.mockResolvedValue({
      id: submissionId,
      taskId,
      criteriaRevision: 1,
      task: {
        id: taskId,
        workspaceId,
        status: "SUBMITTED",
        currentRevision: 1,
        archivedAt: null,
      },
      evidence: [makeEvidence({ fileSize: 4 * 1024 * 1024 + 1 })],
    });

    const response = await callPost();

    expect(response.status).toBe(413);
    expect(await response.json()).toEqual({ error: "EVIDENCE_SIZE_LIMIT" });
    expect(mocks.storageDownload).not.toHaveBeenCalled();
    expect(mocks.createProvider).not.toHaveBeenCalled();
  });

  it("rejects an oversized Storage blob before copying its bytes", async () => {
    mocks.storageDownload.mockResolvedValue({
      data: new Blob(["x".repeat(4 * 1024 * 1024 + 1)]),
      error: null,
    });

    const response = await callPost();

    expect(response.status).toBe(413);
    expect(await response.json()).toEqual({
      error: "EVIDENCE_SIZE_LIMIT",
    });
    expect(mocks.createProvider).not.toHaveBeenCalled();
  });

  it("rejects evidence without a valid stored hash before provider execution", async () => {
    mocks.storageDownload.mockResolvedValue({
      data: new Blob(["hello"], { type: "text/plain" }),
      error: null,
    });

    const response = await callPost();

    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({
      error: "EVIDENCE_INTEGRITY_MISSING_HASH",
    });
    expect(mocks.createProvider).not.toHaveBeenCalled();
    expect(mocks.providerAssess).not.toHaveBeenCalled();
  });

  it("does not require text extraction for image evidence", async () => {
    tx.submission.findFirst.mockResolvedValue({
      id: submissionId,
      taskId,
      criteriaRevision: 1,
      task: {
        id: taskId,
        workspaceId,
        status: "SUBMITTED",
        currentRevision: 1,
        archivedAt: null,
      },
      evidence: [
        makeEvidence({
          mimeType: "image/png",
          extractionStatus: "UNAVAILABLE",
          extractedText: null,
        }),
      ],
    });

    const response = await callPost();

    expect(mocks.storageDownload).toHaveBeenCalledTimes(1);

    // The image passed the extraction gate; Storage failed intentionally.
    expect(response.status).not.toBe(409);
  });
});
