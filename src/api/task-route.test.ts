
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

import { PATCH } from "@/app/api/tasks/[taskId]/route";

const userId = "d22a6817-5a89-42a8-88ca-c281db8cf58e";
const taskId = "a59d1f7e-fac1-4a50-b54a-19dfb8e2b307";
const workspaceId = "b59d1f7e-fac1-4a50-b54a-19dfb8e2b308";

const user = {
  id: userId,
  email: "owner@example.com",
};

const currentTask = {
  id: taskId,
  workspaceId,
  currentRevision: 2,
  archivedAt: null,
  status: "IN_PROGRESS",
};

const updatedTask = {
  ...currentTask,
  title: "Updated task",
};

const tx = {
  $queryRaw: vi.fn(),
  task: {
    findFirst: vi.fn(),
    update: vi.fn(),
  },
  auditEvent: {
    create: vi.fn(),
  },
};

function makeRequest(body: unknown, origin = "http://localhost") {
  return new Request(
    `http://localhost/api/tasks/${taskId}`,
    {
      method: "PATCH",
      headers: {
        "content-type": "application/json",
        origin,
      },
      body: JSON.stringify(body),
    },
  );
}

async function callPatch(request: Request) {
  return PATCH(request, {
    params: Promise.resolve({ taskId }),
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
  tx.task.findFirst.mockResolvedValue(currentTask);
  tx.task.update.mockResolvedValue(updatedTask);
  tx.auditEvent.create.mockResolvedValue({ id: "audit-id" });
});

describe("PATCH /api/tasks/[taskId]", () => {
  it("rejects requests from an untrusted origin", async () => {
    const response = await callPatch(
      makeRequest(
        { title: "Updated task" },
        "https://attacker.example",
      ),
    );

    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({
      error: "UNTRUSTED_ORIGIN",
    });

    expect(mocks.getAuthenticatedUser).not.toHaveBeenCalled();
    expect(mocks.withAuthenticatedDatabase).not.toHaveBeenCalled();
  });

  it("rejects unauthenticated requests", async () => {
    mocks.getAuthenticatedUser.mockResolvedValue(null);

    const response = await callPatch(
      makeRequest({ title: "Updated task" }),
    );

    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({
      error: "UNAUTHENTICATED",
    });

    expect(mocks.withAuthenticatedDatabase).not.toHaveBeenCalled();
  });

  it("returns 404 when the task cannot be locked", async () => {
    tx.$queryRaw.mockResolvedValue([]);

    const response = await callPatch(
      makeRequest({ title: "Updated task" }),
    );

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({
      error: "TASK_NOT_FOUND",
    });

    expect(tx.task.findFirst).not.toHaveBeenCalled();
    expect(tx.task.update).not.toHaveBeenCalled();
    expect(tx.auditEvent.create).not.toHaveBeenCalled();
  });

  it("locks the task before re-reading its current state", async () => {
    const executionOrder: string[] = [];

    tx.$queryRaw.mockImplementation(async () => {
      executionOrder.push("lock");
      return [{ id: taskId }];
    });

    tx.task.findFirst.mockImplementation(async () => {
      executionOrder.push("read");
      return currentTask;
    });

    const response = await callPatch(
      makeRequest({ title: "Updated task" }),
    );

    expect(response.status).toBe(200);
    expect(executionOrder).toEqual(["lock", "read"]);
  });

  it("rejects a task whose status became locked", async () => {
    tx.task.findFirst.mockResolvedValue({
      ...currentTask,
      status: "UNDER_VERIFICATION",
    });

    const response = await callPatch(
      makeRequest({ title: "Updated task" }),
    );

    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({
      error: "TASK_LOCKED",
    });

    expect(tx.task.update).not.toHaveBeenCalled();
    expect(tx.auditEvent.create).not.toHaveBeenCalled();
  });

  it("increments the revision when criteria are updated", async () => {
    const criteria = [
      {
        title: "Application starts",
        expectedCondition: "The application launches successfully.",
        validationInstructions: "",
        required: true,
      },
    ];

    const response = await callPatch(
      makeRequest({ criteria }),
    );

    expect(response.status).toBe(200);

    expect(tx.task.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: taskId },
        data: expect.objectContaining({
          currentRevision: 3,
          criteria: {
            create: [
              expect.objectContaining({
                title: "Application starts",
                revision: 3,
                displayOrder: 1,
              }),
            ],
          },
        }),
      }),
    );

    expect(tx.auditEvent.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          taskId,
          actorUserId: userId,
          eventType: "TASK_UPDATED",
          metadata: expect.objectContaining({
            revision: 3,
          }),
        }),
      }),
    );
  });

  it("does not increment the revision for a metadata-only update", async () => {
    const response = await callPatch(
      makeRequest({ title: "Updated task" }),
    );

    expect(response.status).toBe(200);

    const updateArgument = tx.task.update.mock.calls[0][0];

    expect(updateArgument.data).toEqual(
      expect.objectContaining({
        title: "Updated task",
      }),
    );

    expect(updateArgument.data).not.toHaveProperty(
      "currentRevision",
    );

    expect(updateArgument.data).not.toHaveProperty("criteria");

    expect(tx.auditEvent.create).toHaveBeenCalledTimes(1);
  });
});
