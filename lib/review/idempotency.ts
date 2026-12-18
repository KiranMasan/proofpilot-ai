
import { createHash } from "node:crypto";

export type ReviewFingerprintInput = {
  decision: "APPROVED" | "CHANGES_REQUESTED" | "REJECTED";
  comments: string;
  overrideReason?: string;
};

export function createReviewRequestHash(
  taskId: string,
  reviewerUserId: string,
  input: ReviewFingerprintInput,
): string {
  const canonicalPayload = JSON.stringify({
    taskId,
    reviewerUserId,
    decision: input.decision,
    comments: input.comments,
    overrideReason: input.overrideReason ?? null,
  });

  return createHash("sha256")
    .update(canonicalPayload)
    .digest("hex");
}

export function isPrismaUniqueConstraintError(
  error: unknown,
): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "P2002"
  );
}
