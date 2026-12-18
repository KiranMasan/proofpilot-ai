
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getAuthenticatedUser: vi.fn(),
  getWorkspaceForUser: vi.fn(),
  withAuthenticatedDatabase: vi.fn(),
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

import { POST } from "@/app/api/tasks/[taskId]/review/route";
import { createReviewRequestHash } from "@/lib/review/idempotency";

const userId = "d22a6817-5a89-42a8-88ca-c281db8cf58e";
const taskId = "a59d1f7e-fac1-4a50-b54a-19dfb8e2b307";
const workspaceId = "b59d1f7e-fac1-4a50-b54a-19dfb8e2b308";
const submissionId = "c59d1f7e-fac1-4a50-b54a-19dfb8e2b309";
const runId = "d59d1f7e-fac1-4a50-b54a-19dfb8e2b310";
const reviewId = "e59d1f7e-fac1-4a50-b54a-19dfb8e2b311";
const criterionId = "f59d1f7e-fac1-4a50-b54a-19dfb8e2b312";
const idempotencyKey = "a59d1f7e-fac1-4a50-b54a-19dfb8e2b313";

const user = {
  id: userId,
  email: "reviewer@example.com",
};

const input = {
  decision: "APPROVED" as const,
  comments: "",
};

const task = {
  id: taskId,
  workspaceId,
  currentRevision: 1,
  archivedAt: null,
  status: "UNDER_VERIFICATION",
};

const submission = {
  id: submissionId,
  taskId,
  version: 1,
  criteriaRevision: 1,
};

const run = {
  id: runId,
  submissionId,
  status: "COMPLETED",
  attempt: 1,
  startedAt: new Date("2026-01-01T00:00:00.000Z"),
  results: [],
};

const createdReview = {
  id: reviewId,
  taskId,
  submissionId,
  verificationRunId: runId,
  reviewerUserId: userId,
  decision: "APPROVED",
  comments: "",
  overrideReason: null,
  idempotencyKey,
  requestHash: "",
};

const tx = {
  $queryRaw: vi.fn(),
  review: {
    findFirst: vi.fn(),
    create: vi.fn(),
  },
  task: {
    findFirst: vi.fn(),
    update: vi.fn(),
  },
  submission: {
    findFirst: vi.fn(),
  },
  verificationRun: {
    findFirst: vi.fn(),
  },
  acceptanceCriterion: {
    findMany: vi.fn(),
  },
  auditEvent: {
    create: vi.fn(),
  },
};

function makeRequest(
  body: unknown = input,
  options: {
    key?: string;
    origin?: string;
  } = {},
) {
  const headers = new Headers({
    "content-type": "application/json",
    origin: options.origin ?? "http://localhost",
  });

  if (options.key !== undefined) {
    headers.set("Idempotency-Key", options.key);
  }

  return new Request(
    `http://localhost/api/tasks/${taskId}/review`,
    {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    },
  );
}

async function callPost(request: Request) {
  return POST(request, {
    params: Promise.resolve({ taskId }),
  });
}

function setExistingReview(
  hash: string,
  existingTaskId = taskId,
) {
  tx.review.findFirst.mockResolvedValue({
    ...createdReview,
    taskId: existingTaskId,
    requestHash: hash,
  });
}

beforeEach(() => {
  vi.resetAllMocks();

  mocks.getAuthenticatedUser.mockResolvedValue(user);

  mocks.getWorkspaceForUser.mockResolvedValue({
    workspaceId,
    role: "OWNER",
  });

  mocks.withAuthenticatedDatabase.mockImplementation(
    async (
      _userId: string,
      operation: (transaction: never) => Promise<unknown>,
    ) => operation(tx as never),
  );

  tx.$queryRaw.mockResolvedValue([{ id: taskId }]);

  tx.review.findFirst.mockResolvedValue(null);
  tx.review.create.mockResolvedValue(createdReview);

  tx.task.findFirst.mockResolvedValue(task);
  tx.task.update.mockResolvedValue(task);

  tx.submission.findFirst.mockResolvedValue(submission);

  tx.verificationRun.findFirst.mockResolvedValue(run);

  tx.acceptanceCriterion.findMany.mockResolvedValue([]);

  tx.auditEvent.create.mockResolvedValue({
    id: "audit-event-id",
  });
});

describe("POST /api/tasks/[taskId]/review", () => {
  it("rejects requests from an untrusted origin", async () => {
    const response = await callPost(
      makeRequest(input, {
        key: idempotencyKey,
        origin: "https://attacker.example",
      }),
    );

    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({
      error: "UNTRUSTED_ORIGIN",
    });

    expect(mocks.getAuthenticatedUser).not.toHaveBeenCalled();
  });

  it("rejects unauthenticated requests", async () => {
    mocks.getAuthenticatedUser.mockResolvedValue(null);

    const response = await callPost(
      makeRequest(input, { key: idempotencyKey }),
    );

    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({
      error: "UNAUTHENTICATED",
    });
  });

  it("rejects requests without an idempotency key", async () => {
    const response = await callPost(makeRequest(input));

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      error: "IDEMPOTENCY_KEY_REQUIRED",
    });

    expect(mocks.withAuthenticatedDatabase).not.toHaveBeenCalled();
  });

  it("rejects malformed idempotency keys", async () => {
    const response = await callPost(
      makeRequest(input, { key: "not-a-valid-uuid" }),
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      error: "IDEMPOTENCY_KEY_REQUIRED",
    });

    expect(mocks.withAuthenticatedDatabase).not.toHaveBeenCalled();
  });

  it("returns the original review when the same request is replayed", async () => {
    const requestHash = createReviewRequestHash(
      taskId,
      userId,
      input,
    );

    setExistingReview(requestHash);

    const response = await callPost(
      makeRequest(input, { key: idempotencyKey }),
    );

    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.replayed).toBe(true);
    expect(body.review.id).toBe(reviewId);

    expect(tx.review.create).not.toHaveBeenCalled();
    expect(tx.auditEvent.create).not.toHaveBeenCalled();
  });

  it("rejects reuse of a key with a different request payload", async () => {
    const originalHash = createReviewRequestHash(
      taskId,
      userId,
      input,
    );

    setExistingReview(originalHash);

    const changedInput = {
      decision: "REJECTED" as const,
      comments: "Evidence is insufficient.",
    };

    const response = await callPost(
      makeRequest(changedInput, {
        key: idempotencyKey,
      }),
    );

    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({
      error: "IDEMPOTENCY_KEY_REUSED",
    });

    expect(tx.review.create).not.toHaveBeenCalled();
  });

  it("creates a review and audit event for a valid request", async () => {
    const response = await callPost(
      makeRequest(input, { key: idempotencyKey }),
    );

    const body = await response.json();

    expect(response.status).toBe(201);
    expect(body.replayed).toBe(false);
    expect(body.review.id).toBe(reviewId);

    expect(tx.review.create).toHaveBeenCalledTimes(1);
    expect(tx.task.update).toHaveBeenCalledTimes(1);
    expect(tx.auditEvent.create).toHaveBeenCalledTimes(1);

    expect(tx.review.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        taskId,
        submissionId,
        verificationRunId: runId,
        reviewerUserId: userId,
        decision: "APPROVED",
        idempotencyKey,
      }),
    });
  });

  it("requires an override reason when required criteria are unresolved", async () => {
    tx.acceptanceCriterion.findMany.mockResolvedValue([
      { id: criterionId },
    ]);

    const response = await callPost(
      makeRequest(input, { key: idempotencyKey }),
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      error: "OVERRIDE_REASON_REQUIRED",
    });

    expect(tx.review.create).not.toHaveBeenCalled();
    expect(tx.auditEvent.create).not.toHaveBeenCalled();
  });
});
