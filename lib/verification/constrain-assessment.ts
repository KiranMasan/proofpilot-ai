
import { verificationOutputSchema } from "./contract";
import type { VerificationOutput } from "./contract";

type Criterion = {
  id: string;
};

type EvidenceItem = {
  id: string;
  extractedText: string | null;
  mimeType: string;
};

export type ConstrainedAssessmentResult =
  VerificationOutput["results"][number];

export function constrainAssessment(
  output: unknown,
  criteria: Criterion[],
  evidence: EvidenceItem[],
): ConstrainedAssessmentResult[] {
  const parsed = verificationOutputSchema.parse(output);

  const criterionIds = new Set(criteria.map((item) => item.id));

  const receivedIds = parsed.results.map(
    (result) => result.criterionId,
  );

  if (new Set(receivedIds).size !== receivedIds.length) {
    throw new Error("DUPLICATE_CRITERION_RESULT");
  }

  if (receivedIds.some((id) => !criterionIds.has(id))) {
    throw new Error("UNKNOWN_CRITERION_RESULT");
  }

  const evidenceById = new Map(
    evidence.map((item) => [item.id, item]),
  );

  const received = new Map(
    parsed.results.map((result) => [
      result.criterionId,
      result,
    ]),
  );

  return criteria.map((criterion): ConstrainedAssessmentResult => {
    const result = received.get(criterion.id);

    if (!result) {
      return inconclusive(
        criterion.id,
        "No valid result was returned for this criterion.",
      );
    }

    const references = result.evidence.filter((reference) => {
      const source = evidenceById.get(reference.evidenceId);

      if (!source || !reference.locator.trim()) {
        return false;
      }

      if (source.extractedText !== null) {
        return (
          reference.excerpt.length > 0 &&
          source.extractedText.includes(reference.excerpt)
        );
      }

      return (
        source.mimeType.startsWith("image/") &&
        reference.excerpt.length > 0
      );
    });

    if (
      result.status !== "INCONCLUSIVE" &&
      references.length === 0
    ) {
      return inconclusive(
        criterion.id,
        "The assessment did not provide a verifiable reference to submitted evidence.",
      );
    }

    return {
      ...result,
      evidence: references,
    };
  });
}

function inconclusive(
  criterionId: string,
  explanation: string,
): ConstrainedAssessmentResult {
  return {
    criterionId,
    status: "INCONCLUSIVE",
    explanation,
    confidenceEstimate: null,
    missingInformation: [
      "A traceable evidence reference is unavailable.",
    ],
    suggestedAction: "Review the submitted evidence manually.",
    evidence: [],
  };
}
