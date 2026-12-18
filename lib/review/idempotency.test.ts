
import { describe, expect, it } from "vitest";
import { idempotencyKeySchema } from "@/lib/http/idempotency";
import {
  createReviewRequestHash,
  isPrismaUniqueConstraintError,
} from "./idempotency";

const taskId = "a59d1f7e-fac1-4a50-b54a-19dfb8e2b307";
const reviewerId = "d22a6817-5a89-42a8-88ca-c281db8cf58e";

const input = {
  decision: "APPROVED" as const,
  comments: "Evidence reviewed.",
  overrideReason: undefined,
};

describe("review idempotency", () => {
  it("produces a deterministic SHA-256 fingerprint", () => {
    const first = createReviewRequestHash(taskId, reviewerId, input);
    const second = createReviewRequestHash(taskId, reviewerId, input);

    expect(first).toBe(second);
    expect(first).toMatch(/^[a-f0-9]{64}$/);
  });

  it("changes the fingerprint when the task changes", () => {
    const first = createReviewRequestHash(taskId, reviewerId, input);
    const second = createReviewRequestHash(
      "b59d1f7e-fac1-4a50-b54a-19dfb8e2b308",
      reviewerId,
      input,
    );

    expect(first).not.toBe(second);
  });

  it("changes the fingerprint when the reviewer changes", () => {
    const first = createReviewRequestHash(taskId, reviewerId, input);
    const second = createReviewRequestHash(
      taskId,
      "c59d1f7e-fac1-4a50-b54a-19dfb8e2b309",
      input,
    );

    expect(first).not.toBe(second);
  });

  it("changes the fingerprint when the decision changes", () => {
    const first = createReviewRequestHash(taskId, reviewerId, input);
    const second = createReviewRequestHash(taskId, reviewerId, {
      ...input,
      decision: "CHANGES_REQUESTED",
    });

    expect(first).not.toBe(second);
  });

  it("changes the fingerprint when comments change", () => {
    const first = createReviewRequestHash(taskId, reviewerId, input);
    const second = createReviewRequestHash(taskId, reviewerId, {
      ...input,
      comments: "Different review comments.",
    });

    expect(first).not.toBe(second);
  });

  it("distinguishes an override reason", () => {
    const first = createReviewRequestHash(taskId, reviewerId, input);
    const second = createReviewRequestHash(taskId, reviewerId, {
      ...input,
      overrideReason: "Manual evidence exception approved.",
    });

    expect(first).not.toBe(second);
  });

  it("accepts a valid UUID idempotency key", () => {
    expect(
      idempotencyKeySchema.safeParse(
        "a59d1f7e-fac1-4a50-b54a-19dfb8e2b307",
      ).success,
    ).toBe(true);
  });

  it("rejects missing and malformed idempotency keys", () => {
    expect(idempotencyKeySchema.safeParse(null).success).toBe(false);
    expect(idempotencyKeySchema.safeParse("not-a-uuid").success).toBe(false);
    expect(idempotencyKeySchema.safeParse("").success).toBe(false);
  });

  it("recognizes Prisma unique constraint errors", () => {
    expect(
      isPrismaUniqueConstraintError({ code: "P2002" }),
    ).toBe(true);
  });

  it("does not classify unrelated errors as unique conflicts", () => {
    expect(
      isPrismaUniqueConstraintError({ code: "P2025" }),
    ).toBe(false);

    expect(isPrismaUniqueConstraintError(new Error("Database unavailable")))
      .toBe(false);

    expect(isPrismaUniqueConstraintError(null)).toBe(false);
  });
});
