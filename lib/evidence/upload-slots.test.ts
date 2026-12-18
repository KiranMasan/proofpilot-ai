import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  withAuthenticatedDatabase: vi.fn(),
}));

vi.mock("@/lib/db/scoped", () => ({
  withAuthenticatedDatabase: mocks.withAuthenticatedDatabase,
}));

import {
  acquireGlobalUploadSlot,
  releaseGlobalUploadSlot,
  UPLOAD_SLOT_LEASE_SECONDS,
} from "./upload-slots";

const userId = "d22a6817-5a89-42a8-88ca-c281db8cf58e";
const leaseExpiry = new Date("2026-12-16T10:00:00.000Z");
const tx = { $queryRaw: vi.fn() };

beforeEach(() => {
  vi.resetAllMocks();
  tx.$queryRaw.mockResolvedValue([
    {
      slot_id: 2,
      lease_token: "11111111-1111-4111-8111-111111111111",
      lease_expires_at: leaseExpiry,
    },
  ]);
  mocks.withAuthenticatedDatabase.mockImplementation(
    async (
      _id: string,
      operation: (transaction: typeof tx) => Promise<unknown>,
    ) => operation(tx),
  );
});

describe("global upload slot client", () => {
  it("binds acquisition to the authenticated user and configured lease", async () => {
    const lease = await acquireGlobalUploadSlot(userId);

    expect(lease).toEqual({
      slotId: 2,
      leaseToken: "11111111-1111-4111-8111-111111111111",
      leaseOwnerUserId: userId,
      leaseExpiresAt: leaseExpiry,
    });
    expect(mocks.withAuthenticatedDatabase.mock.calls[0][0]).toBe(userId);
    expect(tx.$queryRaw.mock.calls[0][0].join("")).toContain(
      "proofpilot_acquire_upload_slot",
    );
    expect(tx.$queryRaw.mock.calls[0].slice(1)).toEqual([
      userId,
      expect.stringMatching(
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
      ),
      UPLOAD_SLOT_LEASE_SECONDS,
    ]);
  });

  it("returns no lease when all three database slots are occupied", async () => {
    tx.$queryRaw.mockResolvedValue([]);

    await expect(acquireGlobalUploadSlot(userId)).resolves.toBeNull();
  });

  it("propagates acquisition failures so the API can fail closed", async () => {
    mocks.withAuthenticatedDatabase.mockRejectedValue(
      new Error("database unavailable"),
    );

    await expect(acquireGlobalUploadSlot(userId)).rejects.toThrow(
      "database unavailable",
    );
  });

  it("releases with the exact slot, owner, and lease token", async () => {
    tx.$queryRaw.mockResolvedValue([{ released: true }]);

    const released = await releaseGlobalUploadSlot({
      slotId: 2,
      leaseToken: "11111111-1111-4111-8111-111111111111",
      leaseOwnerUserId: userId,
      leaseExpiresAt: leaseExpiry,
    });

    expect(released).toBe(true);
    expect(mocks.withAuthenticatedDatabase.mock.calls[0][0]).toBe(userId);
    expect(tx.$queryRaw.mock.calls[0][0].join("")).toContain(
      "proofpilot_release_upload_slot",
    );
    expect(tx.$queryRaw.mock.calls[0].slice(1)).toEqual([
      2,
      userId,
      "11111111-1111-4111-8111-111111111111",
    ]);
  });

  it("treats a stale or mismatched token as not released", async () => {
    tx.$queryRaw.mockResolvedValue([{ released: false }]);

    await expect(
      releaseGlobalUploadSlot({
        slotId: 2,
        leaseToken: "11111111-1111-4111-8111-111111111111",
        leaseOwnerUserId: userId,
        leaseExpiresAt: leaseExpiry,
      }),
    ).resolves.toBe(false);
  });
});
