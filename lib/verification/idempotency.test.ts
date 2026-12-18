import { describe, expect, it } from "vitest";
import { createVerificationRequestHash } from "./idempotency";

const request = {
  requesterUserId: "d22a6817-5a89-42a8-88ca-c281db8cf58e",
  submissionId: "a59d1f7e-fac1-4a50-b54a-19dfb8e2b307",
  criteriaRevision: 3,
  evidence: [
    { id: "c59d1f7e-fac1-4a50-b54a-19dfb8e2b309", sha256: "a".repeat(64) },
    { id: "b59d1f7e-fac1-4a50-b54a-19dfb8e2b308", sha256: "b".repeat(64) },
  ],
  provider: "gemini",
  model: "test-model",
  mode: "AI",
  hostedDisclosureAccepted: true,
};

describe("verification idempotency fingerprint", () => {
  it("is deterministic and independent of evidence ordering", () => {
    expect(createVerificationRequestHash(request)).toBe(
      createVerificationRequestHash({
        ...request,
        evidence: [...request.evidence].reverse(),
      }),
    );
  });

  it("changes when the submission evidence set changes", () => {
    expect(
      createVerificationRequestHash({
        ...request,
        evidence: request.evidence.slice(1),
      }),
    ).not.toBe(createVerificationRequestHash(request));
  });

  it("binds the fingerprint to provider and disclosure consent", () => {
    expect(
      createVerificationRequestHash({ ...request, provider: "groq" }),
    ).not.toBe(createVerificationRequestHash(request));
    expect(
      createVerificationRequestHash({
        ...request,
        hostedDisclosureAccepted: false,
      }),
    ).not.toBe(createVerificationRequestHash(request));
  });
});
