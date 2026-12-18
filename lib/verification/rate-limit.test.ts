import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  checkVerificationStartLimit,
  VERIFICATION_START_LIMIT,
  VERIFICATION_START_WINDOW_SECONDS,
} from "./rate-limit";

const requesterUserId = "d22a6817-5a89-42a8-88ca-c281db8cf58e";
const tx = { $queryRaw: vi.fn() };

beforeEach(() => {
  vi.resetAllMocks();
  tx.$queryRaw
    .mockResolvedValueOnce([{ id: requesterUserId }])
    .mockResolvedValueOnce([{ attemptCount: 2, retryAfterSeconds: 0 }]);
});

describe("verification start rate limit", () => {
  it("serializes per requester and allows requests below the rolling limit", async () => {
    await expect(
      checkVerificationStartLimit(tx as never, requesterUserId),
    ).resolves.toEqual({ allowed: true, retryAfterSeconds: 0 });

    expect(tx.$queryRaw).toHaveBeenCalledTimes(2);
    expect(tx.$queryRaw.mock.calls[0][0].join("?")).toContain("FOR UPDATE");
    expect(tx.$queryRaw.mock.calls[1][0].join("?")).toContain("clock_timestamp()");
    expect(tx.$queryRaw.mock.calls[1][0].join("?")).toContain(
      '"requestedByUserId" = ?::uuid',
    );
    expect(tx.$queryRaw.mock.calls[1].slice(1)).toContain(requesterUserId);
    expect(VERIFICATION_START_LIMIT).toBe(10);
    expect(VERIFICATION_START_WINDOW_SECONDS).toBe(3600);
  });

  it("denies a new run at the limit and returns the database-computed wait", async () => {
    tx.$queryRaw
      .mockReset()
      .mockResolvedValueOnce([{ id: requesterUserId }])
      .mockResolvedValueOnce([{ attemptCount: 10, retryAfterSeconds: 37 }]);

    await expect(
      checkVerificationStartLimit(tx as never, requesterUserId),
    ).resolves.toEqual({ allowed: false, retryAfterSeconds: 37 });
  });

  it("fails explicitly if the authenticated requester row is missing", async () => {
    tx.$queryRaw.mockReset().mockResolvedValueOnce([]);

    await expect(
      checkVerificationStartLimit(tx as never, requesterUserId),
    ).rejects.toThrow("VERIFICATION_REQUESTER_NOT_FOUND");
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
  });
});
