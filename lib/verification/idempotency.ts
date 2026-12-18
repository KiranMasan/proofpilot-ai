import { createHash } from "node:crypto";

export type VerificationFingerprintInput = {
  requesterUserId: string;
  submissionId: string;
  criteriaRevision: number;
  evidence: Array<{ id: string; sha256: string | null }>;
  provider: string;
  model: string;
  mode: string;
  hostedDisclosureAccepted: boolean;
};

export function createVerificationRequestHash(
  input: VerificationFingerprintInput,
): string {
  const canonicalPayload = JSON.stringify({
    requesterUserId: input.requesterUserId,
    submissionId: input.submissionId,
    criteriaRevision: input.criteriaRevision,
    evidence: [...input.evidence]
      .sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0))
      .map(({ id, sha256 }) => ({ id, sha256: sha256?.toLowerCase() ?? null })),
    provider: input.provider,
    model: input.model,
    mode: input.mode,
    hostedDisclosureAccepted: input.hostedDisclosureAccepted,
  });

  return createHash("sha256").update(canonicalPayload).digest("hex");
}
