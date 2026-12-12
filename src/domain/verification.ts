export type DemoCriterion = {
  id: string;
  title: string;
  required: boolean;
};

export type DemoEvidence = {
  id: string;
  fileName: string;
  criterionIds: string[];
};

export type DemoCriterionResult = {
  criterionId: string;
  status: "SUPPORTED" | "NOT_FOUND";
  explanation: string;
  evidenceIds: string[];
  confidence: null;
  suggestedAction: string;
};

/**
 * This deterministic demo rule checks only whether evidence metadata is linked
 * to a criterion. It does not inspect file bytes or claim the work is complete.
 */
export function assessDemoCriteria(
  criteria: DemoCriterion[],
  evidence: DemoEvidence[],
): DemoCriterionResult[] {
  return criteria.map((criterion) => {
    const linked = evidence.filter((item) => item.criterionIds.includes(criterion.id));
    if (linked.length > 0) {
      return {
        criterionId: criterion.id,
        status: "SUPPORTED",
        explanation: `Demo check: ${linked.length} evidence item(s) are linked to this criterion. File contents were not assessed.`,
        evidenceIds: linked.map((item) => item.id),
        confidence: null,
        suggestedAction: "A human reviewer should inspect the linked evidence.",
      };
    }

    return {
      criterionId: criterion.id,
      status: "NOT_FOUND",
      explanation: "Demo check: no evidence item is linked to this criterion.",
      evidenceIds: [],
      confidence: null,
      suggestedAction: criterion.required
        ? "Attach evidence and resubmit, or ask the reviewer for guidance."
        : "Attach optional evidence if it helps explain the work.",
    };
  });
}

export function canApproveDemoResults(
  criteria: DemoCriterion[],
  results: DemoCriterionResult[],
): boolean {
  const byId = new Map(results.map((result) => [result.criterionId, result]));
  return criteria.every((criterion) => {
    if (!criterion.required) return true;
    const result = byId.get(criterion.id);
    return result?.status === "SUPPORTED" && result.evidenceIds.length > 0;
  });
}
