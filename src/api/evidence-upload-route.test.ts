
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

const mocks = vi.hoisted(() => ({
  getAuthenticatedUser: vi.fn(),
  getWorkspaceForUser: vi.fn(),
  withAuthenticatedDatabase: vi.fn(),
  createSupabaseServerClient: vi.fn(),
  storageFrom: vi.fn(),
  storageUpload: vi.fn(),
  extractEvidenceText: vi.fn(),
  validateEvidenceStructure: vi.fn(),
  acquireGlobalUploadSlot: vi.fn(),
  releaseGlobalUploadSlot: vi.fn(),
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

vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: mocks.createSupabaseServerClient,
}));

vi.mock("@/lib/evidence/files", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/evidence/files")>();

  return {
    ...actual,
    extractEvidenceText: mocks.extractEvidenceText,
    validateEvidenceStructure: mocks.validateEvidenceStructure,
  };
});

vi.mock("@/lib/evidence/upload-slots", () => ({
  acquireGlobalUploadSlot: mocks.acquireGlobalUploadSlot,
  releaseGlobalUploadSlot: mocks.releaseGlobalUploadSlot,
}));

import { POST } from "@/app/api/tasks/[taskId]/evidence/route";

const userId = "d22a6817-5a89-42a8-88ca-c281db8cf58e";
const taskId = "a59d1f7e-fac1-4a50-b54a-19dfb8e2b307";
const workspaceId = "b59d1f7e-fac1-4a50-b54a-19dfb8e2b308";
const submissionId = "c59d1f7e-fac1-4a50-b54a-19dfb8e309";
const evidenceId = "d59d1f7e-fac1-4a50-b54a-19dfb8e310";

const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;
const MAX_MULTIPART_OVERHEAD = 64 * 1024;

const user = {
  id: userId,
  email: "owner@example.com",
};

const membership = {
  workspaceId,
  role: "OWNER",
};

const currentTask = {
  id: taskId,
  workspaceId,
  currentRevision: 2,
  status: "IN_PROGRESS",
};

const pendingSubmission = {
  id: submissionId,
  version: 1,
  evidence: [],
};

const evidence = {
  id: evidenceId,
  submissionId,
  uploadedByUserId: userId,
  storagePath: `${workspaceId}/${taskId}/${userId}/test-nonce`,
  fileName: "proof.txt",
  mimeType: "text/plain",
  fileSize: 5,
  uploadStatus: "PENDING",
  extractionStatus: "PENDING",
};

const tx = {
  $queryRaw: vi.fn(),

  task: {
    findFirst: vi.fn(),
  },

  submission: {
    findFirst: vi.fn(),
    create: vi.fn(),
  },

  evidence: {
    create: vi.fn(),
  },

  auditEvent: {
    create: vi.fn(),
  },
};

function makeRequest(
  options: {
    origin?: string;
    fileType?: string;
    fileContent?: string;
    includeFile?: boolean;
  } = {},
) {
  const {
    origin = "http://localhost",
    fileType = "text/plain",
    fileContent = "hello",
    includeFile = true,
  } = options;

  const form = new FormData();

  if (includeFile) {
    form.append(
      "file",
      new File([fileContent], "proof.txt", {
        type: fileType,
      }),
    );
  }

  return new Request(
    `http://localhost/api/tasks/${taskId}/evidence`,
    {
      method: "POST",
      headers: {
        origin,
      },
      body: form,
    },
  );
}

async function callPost(request: Request) {
  return POST(request, {
    params: Promise.resolve({ taskId }),
  });
}

beforeEach(() => {
  vi.resetAllMocks();

  vi.stubEnv("SUPABASE_STORAGE_BUCKET", "proofpilot-evidence");
  vi.stubEnv("MAX_UPLOAD_BYTES", String(MAX_UPLOAD_BYTES));

  mocks.getAuthenticatedUser.mockResolvedValue(user);
  mocks.acquireGlobalUploadSlot.mockResolvedValue({
    slotId: 1,
    leaseToken: "11111111-1111-4111-8111-111111111111",
    leaseOwnerUserId: userId,
    leaseExpiresAt: new Date(Date.now() + 120_000),
  });
  mocks.releaseGlobalUploadSlot.mockResolvedValue(true);

  mocks.getWorkspaceForUser.mockResolvedValue(membership);

  mocks.withAuthenticatedDatabase.mockImplementation(
    async (
      _userId: string,
      operation: (transaction: never) => Promise<unknown>,
    ) => operation(tx as never),
  );

  mocks.createSupabaseServerClient.mockResolvedValue({
    storage: {
      from: mocks.storageFrom,
    },
  });

  mocks.storageFrom.mockReturnValue({
    upload: mocks.storageUpload,
  });

  mocks.storageUpload.mockResolvedValue({
    data: {
      path: evidence.storagePath,
    },
    error: null,
  });

  mocks.extractEvidenceText.mockResolvedValue("hello");
  mocks.validateEvidenceStructure.mockResolvedValue({ ok: true });

  tx.$queryRaw.mockImplementation((strings: TemplateStringsArray) => {
    const sql = strings.join("");
    if (sql.includes('SET "uploadStatus" = \'STORED\'')) {
      return Promise.resolve([{ id: evidenceId }]);
    }
    return Promise.resolve([{ id: taskId }]);
  });

  tx.task.findFirst.mockResolvedValue(currentTask);

  tx.submission.findFirst.mockResolvedValue(pendingSubmission);

  tx.evidence.create.mockResolvedValue(evidence);

  tx.auditEvent.create.mockResolvedValue({
    id: "audit-id",
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("POST /api/tasks/[taskId]/evidence", () => {
  it("returns 429 without reading the request body when no global slot is available", async () => {
    mocks.acquireGlobalUploadSlot.mockResolvedValue(null);
    const request = makeRequest({
      fileContent: "Acceptance evidence",
    });

    const response = await callPost(request);

    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("120");
    expect(await response.json()).toEqual({
      error: "UPLOAD_SLOT_FULL",
      retryAfterSeconds: 120,
    });
    expect(request.bodyUsed).toBe(false);
    expect(mocks.storageUpload).not.toHaveBeenCalled();
  });

  it("fails closed with 503 without reading the body when PostgreSQL slot acquisition fails", async () => {
    mocks.acquireGlobalUploadSlot.mockRejectedValue(
      new Error("database unavailable"),
    );
    const request = makeRequest();

    const response = await callPost(request);

    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({
      error: "UPLOAD_CAPACITY_UNAVAILABLE",
    });
    expect(request.bodyUsed).toBe(false);
    expect(mocks.storageUpload).not.toHaveBeenCalled();
    expect(mocks.releaseGlobalUploadSlot).not.toHaveBeenCalled();
  });

  it("rejects non-multipart requests before acquiring a slot or reading the body", async () => {
    const request = new Request(
      `http://localhost/api/tasks/${taskId}/evidence`,
      {
        method: "POST",
        headers: {
          origin: "http://localhost",
          "content-type": "application/json",
        },
        body: JSON.stringify({ file: "not multipart" }),
      },
    );

    const response = await callPost(request);

    expect(response.status).toBe(415);
    expect(await response.json()).toEqual({
      error: "UNSUPPORTED_CONTENT_TYPE",
    });
    expect(request.bodyUsed).toBe(false);
    expect(mocks.acquireGlobalUploadSlot).not.toHaveBeenCalled();
  });

  it("rejects requests from an untrusted origin", async () => {
    const response = await callPost(
      makeRequest({
        origin: "https://attacker.example",
      }),
    );

    expect(response.status).toBe(403);

    expect(await response.json()).toEqual({
      error: "UNTRUSTED_ORIGIN",
    });

    expect(mocks.getAuthenticatedUser).not.toHaveBeenCalled();
    expect(mocks.withAuthenticatedDatabase).not.toHaveBeenCalled();
    expect(mocks.storageUpload).not.toHaveBeenCalled();
  });

  it("rejects unauthenticated requests", async () => {
    mocks.getAuthenticatedUser.mockResolvedValue(null);

    const response = await callPost(makeRequest());

    expect(response.status).toBe(401);

    expect(await response.json()).toEqual({
      error: "UNAUTHENTICATED",
    });

    expect(mocks.withAuthenticatedDatabase).not.toHaveBeenCalled();
    expect(mocks.storageUpload).not.toHaveBeenCalled();
  });

  it("rejects a request without a file", async () => {
    const response = await callPost(
      makeRequest({
        includeFile: false,
      }),
    );

    expect(response.status).toBe(400);

    expect(await response.json()).toEqual({
      error: "INVALID_FILE_SIZE",
    });

    expect(mocks.withAuthenticatedDatabase).not.toHaveBeenCalled();
    expect(mocks.storageUpload).not.toHaveBeenCalled();
  });

  it("rejects a file whose declared MIME type does not match its content", async () => {
    const response = await callPost(
      makeRequest({
        fileType: "application/pdf",
        fileContent: "this is not a PDF",
      }),
    );

    expect(response.status).toBe(415);

    expect(await response.json()).toEqual({
      error: "UNSUPPORTED_OR_MISMATCHED_FILE",
    });

    expect(mocks.withAuthenticatedDatabase).not.toHaveBeenCalled();
    expect(mocks.storageUpload).not.toHaveBeenCalled();
  });

  it("rejects a signature-valid file with an invalid internal structure", async () => {
    mocks.validateEvidenceStructure.mockResolvedValue({
      ok: false,
      reason: "INVALID_STRUCTURE",
    });

    const response = await callPost(makeRequest());

    expect(response.status).toBe(415);
    expect(await response.json()).toEqual({
      error: "INVALID_FILE_STRUCTURE",
    });
    expect(mocks.withAuthenticatedDatabase).not.toHaveBeenCalled();
    expect(mocks.storageUpload).not.toHaveBeenCalled();
    expect(mocks.releaseGlobalUploadSlot).toHaveBeenCalledTimes(1);
  });



  it("rejects multiple file fields", async () => {
    const form = new FormData();

    form.append(
      "file",
      new File(["first"], "first.txt", {
        type: "text/plain",
      }),
    );

    form.append(
      "file",
      new File(["second"], "second.txt", {
        type: "text/plain",
      }),
    );

    const request = new Request(
      `http://localhost/api/tasks/${taskId}/evidence`,
      {
        method: "POST",
        headers: {
          origin: "http://localhost",
        },
        body: form,
      },
    );

    const response = await callPost(request);

    expect(response.status).toBe(400);

    expect(await response.json()).toEqual({
      error: "ONE_FILE_PER_UPLOAD",
    });

    expect(mocks.withAuthenticatedDatabase).not.toHaveBeenCalled();
    expect(mocks.storageUpload).not.toHaveBeenCalled();
  });

  it("rejects unexpected multipart fields", async () => {
    const form = new FormData();

    form.append(
      "file",
      new File(["evidence"], "evidence.txt", {
        type: "text/plain",
      }),
    );

    form.append("extra", "unexpected-value");

    const request = new Request(
      `http://localhost/api/tasks/${taskId}/evidence`,
      {
        method: "POST",
        headers: {
          origin: "http://localhost",
        },
        body: form,
      },
    );

    const response = await callPost(request);

    expect(response.status).toBe(400);

    expect(await response.json()).toEqual({
      error: "UNEXPECTED_MULTIPART_FIELD",
    });

    expect(mocks.withAuthenticatedDatabase).not.toHaveBeenCalled();
    expect(mocks.storageUpload).not.toHaveBeenCalled();
  });

  it("rejects an upload limit above the permitted maximum", async () => {
    vi.stubEnv(
      "MAX_UPLOAD_BYTES",
      String(MAX_UPLOAD_BYTES + 1),
    );

    const response = await callPost(makeRequest());

    expect(response.status).toBe(500);

    expect(await response.json()).toEqual({
      error: "UPLOAD_LIMIT_MISCONFIGURED",
    });

    expect(mocks.withAuthenticatedDatabase).not.toHaveBeenCalled();
    expect(mocks.storageUpload).not.toHaveBeenCalled();
  });

  it("rejects an upload limit that is not a valid positive integer", async () => {
    vi.stubEnv("MAX_UPLOAD_BYTES", "invalid");

    const response = await callPost(makeRequest());

    expect(response.status).toBe(500);

    expect(await response.json()).toEqual({
      error: "UPLOAD_LIMIT_MISCONFIGURED",
    });

    expect(mocks.withAuthenticatedDatabase).not.toHaveBeenCalled();
    expect(mocks.storageUpload).not.toHaveBeenCalled();
  });

  it("rejects a multipart request exceeding the streaming limit", async () => {
    const oversizedContent = "x".repeat(
      MAX_UPLOAD_BYTES + MAX_MULTIPART_OVERHEAD + 1,
    );

    const form = new FormData();

    form.append(
      "file",
      new File([oversizedContent], "large.txt", {
        type: "text/plain",
      }),
    );

    const request = new Request(
      `http://localhost/api/tasks/${taskId}/evidence`,
      {
        method: "POST",
        headers: {
          origin: "http://localhost",
        },
        body: form,
      },
    );

    const response = await callPost(request);

    expect(response.status).toBe(413);

    expect(await response.json()).toEqual({
      error: "UPLOAD_TOO_LARGE",
    });

    expect(mocks.withAuthenticatedDatabase).not.toHaveBeenCalled();
    expect(mocks.storageUpload).not.toHaveBeenCalled();
  });

  it("keeps evidence PENDING when Storage returns an error", async () => {
    mocks.storageUpload.mockResolvedValue({
      data: null,
      error: new Error("Storage upload failed"),
    });

    const response = await callPost(makeRequest());

    expect(response.status).toBe(502);

    expect(await response.json()).toEqual({
      error: "STORAGE_UPLOAD_OUTCOME_UNKNOWN",
    });

    expect(tx.evidence.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          uploadStatus: "PENDING",
        }),
      }),
    );

    expect(
      tx.$queryRaw.mock.calls.some(([strings]) =>
        strings.join("").includes('SET "uploadStatus" = \'STORED\''),
      ),
    ).toBe(false);

    expect(tx.auditEvent.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          eventType: "EVIDENCE_UPLOAD_STARTED",
        }),
      }),
    );
  });

  it("keeps evidence PENDING when the Storage call throws", async () => {
    mocks.storageUpload.mockRejectedValue(
      new Error("Connection interrupted"),
    );

    const response = await callPost(makeRequest());

    expect(response.status).toBe(502);

    expect(await response.json()).toEqual({
      error: "STORAGE_UPLOAD_OUTCOME_UNKNOWN",
    });

    expect(tx.evidence.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          uploadStatus: "PENDING",
        }),
      }),
    );

    expect(
      tx.$queryRaw.mock.calls.some(([strings]) =>
        strings.join("").includes('SET "uploadStatus" = \'STORED\''),
      ),
    ).toBe(false);
  });

  it("does not finalize evidence if the task becomes unavailable", async () => {
    tx.task.findFirst
      .mockResolvedValueOnce(currentTask)
      .mockResolvedValueOnce(null);

    const response = await callPost(makeRequest());

    expect(response.status).toBe(409);

    expect(await response.json()).toEqual({
      error: "TASK_NOT_AVAILABLE",
    });

    expect(mocks.storageUpload).toHaveBeenCalledTimes(1);
    expect(mocks.releaseGlobalUploadSlot).toHaveBeenCalledWith(
      expect.objectContaining({
        slotId: 1,
        leaseOwnerUserId: userId,
      }),
    );

    expect(
      tx.$queryRaw.mock.calls.some(([strings]) =>
        strings.join("").includes('SET "uploadStatus" = \'STORED\''),
      ),
    ).toBe(false);

    expect(tx.evidence.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          uploadStatus: "PENDING",
        }),
      }),
    );
  });

  it("does not mark evidence FAILED when database finalization fails", async () => {
    let databaseCallCount = 0;

    mocks.withAuthenticatedDatabase.mockImplementation(
      async (
        _userId: string,
        operation: (transaction: never) => Promise<unknown>,
      ) => {
        databaseCallCount += 1;

        if (databaseCallCount === 2) {
          throw new Error("Finalization transaction failed");
        }

        return operation(tx as never);
      },
    );

    const response = await callPost(makeRequest());

    expect(response.status).toBe(503);

    expect(await response.json()).toEqual({
      error: "EVIDENCE_UPLOAD_FAILED",
    });

    expect(databaseCallCount).toBe(2);

    expect(mocks.storageUpload).toHaveBeenCalledTimes(1);

    expect(
      tx.$queryRaw.mock.calls.some(([strings]) =>
        strings.join("").includes('SET "uploadStatus" = \'STORED\''),
      ),
    ).toBe(false);
  });

  it("stores evidence successfully after Storage accepts the upload", async () => {
    const response = await callPost(makeRequest());

    expect(response.status).toBe(201);

    expect(await response.json()).toEqual({
      submissionId,
      evidence: {
        id: evidenceId,
        fileName: "proof.txt",
        mimeType: "text/plain",
        fileSize: 5,
        extractionStatus: "COMPLETED",
      },
    });

    expect(mocks.storageFrom).toHaveBeenCalledWith(
      "proofpilot-evidence",
    );

    expect(mocks.storageUpload).toHaveBeenCalledTimes(1);

    const [actualStoragePath, actualBytes, actualOptions] =
      mocks.storageUpload.mock.calls[0];

    expect(actualStoragePath).toMatch(
      new RegExp(
        `^${workspaceId}/${taskId}/${userId}/[0-9a-f-]{36}$`,
      ),
    );

    expect(actualBytes).toBeInstanceOf(Uint8Array);

    expect(Array.from(actualBytes)).toEqual([
      104, 101, 108, 108, 111,
    ]);

    expect(actualOptions).toEqual({
      contentType: "text/plain",
      upsert: false,
    });

    const leaseReservation = tx.$queryRaw.mock.calls.find(([strings]) =>
      strings.join("").includes('SET "uploadLeaseToken"'),
    );
    expect(actualStoragePath.split("/")[3]).toBe(leaseReservation?.[1]);
    expect(leaseReservation?.[0].join("")).toContain("clock_timestamp()");
    expect(leaseReservation?.slice(1)).toEqual([
      expect.stringMatching(
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
      ),
      120,
      evidenceId,
      userId,
    ]);

    const finalization = tx.$queryRaw.mock.calls.find(([strings]) =>
      strings.join("").includes('SET "uploadStatus" = \'STORED\''),
    );
    expect(finalization?.[0].join("")).toContain('"uploadLeaseToken" = ');
    expect(finalization?.[0].join("")).toContain(
      '"uploadLeaseExpiresAt" > timezone',
    );
    expect(finalization?.[0].join("")).toContain(
      '"uploadLeaseToken" = NULL',
    );
    expect(finalization?.slice(1)).toContain(actualStoragePath);
    expect(finalization?.slice(1)).toContain(leaseReservation?.[1]);

    expect(tx.auditEvent.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          eventType: "EVIDENCE_UPLOADED",
        }),
      }),
    );
  });

  it("rejects an upload when the submission evidence count is at its limit", async () => {
    tx.submission.findFirst.mockResolvedValue({
      ...pendingSubmission,
      evidence: Array.from({ length: 10 }, () => ({
        fileSize: 100,
      })),
    });

    const response = await callPost(makeRequest());

    expect(response.status).toBe(413);

    expect(await response.json()).toEqual({
      error: "SUBMISSION_EVIDENCE_LIMIT",
    });

    expect(tx.evidence.create).not.toHaveBeenCalled();
    expect(mocks.storageUpload).not.toHaveBeenCalled();
  });
});
