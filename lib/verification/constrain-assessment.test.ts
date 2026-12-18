
import { describe, expect, it } from "vitest";
import { constrainAssessment } from "./constrain-assessment";

const criterionA = "a59d1f7e-fac1-4a50-b54a-19dfb8e2b307";
const criterionB = "b59d1f7e-fac1-4a50-b54a-19dfb8e2b307";
const unknownCriterion = "c59d1f7e-fac1-4a50-b54a-19dfb8e2b307";

const evidenceId = "d22a6817-5a89-42a8-88ca-c281db8cf58e";
const unknownEvidence = "e22a6817-5a89-42a8-88ca-c281db8cf58e";

const criteria = [
  { id: criterionA },
  { id: criterionB },
];

const evidence = [
  {
    id: evidenceId,
    extractedText: "The requested feature was completed.",
    mimeType: "text/plain",
  },
];

function result(
  criterionId: string,
  evidenceReferences: Array<{
    evidenceId: string;
    locator: string;
    excerpt: string;
  }> = [{
    evidenceId,
    locator: "page 1",
    excerpt: "requested feature",
  }],
) {
  return {
    criterionId,
    status: "SUPPORTED",
    explanation: "The evidence supports the criterion.",
    confidenceEstimate: 0.8,
    missingInformation: [],
    suggestedAction: "Review the evidence.",
    evidence: evidenceReferences,
  };
}

function output(results: ReturnType<typeof result>[]) {
  return {
    summary: "Assessment summary",
    results,
  };
}

describe("constrainAssessment", () => {
  it("rejects duplicate criterion results", () => {
    expect(() =>
      constrainAssessment(
        output([result(criterionA), result(criterionA)]),
        criteria,
        evidence,
      ),
    ).toThrow("DUPLICATE_CRITERION_RESULT");
  });

  it("rejects unknown criterion IDs", () => {
    expect(() =>
      constrainAssessment(
        output([result(unknownCriterion)]),
        criteria,
        evidence,
      ),
    ).toThrow("UNKNOWN_CRITERION_RESULT");
  });

  it("marks missing criteria as inconclusive", () => {
    const results = constrainAssessment(
      output([result(criterionA)]),
      criteria,
      evidence,
    );

    expect(results).toHaveLength(2);
    expect(results[0].status).toBe("SUPPORTED");
    expect(results[1].status).toBe("INCONCLUSIVE");
    expect(results[1].evidence).toEqual([]);
  });

  it("removes references to evidence outside the submission", () => {
    const results = constrainAssessment(
      output([
        result(criterionA, [{
          evidenceId: unknownEvidence,
          locator: "page 1",
          excerpt: "requested feature",
        }]),
      ]),
      criteria,
      evidence,
    );

    expect(results[0].status).toBe("INCONCLUSIVE");
    expect(results[0].evidence).toEqual([]);
  });

  it("rejects text excerpts that do not exist in source evidence", () => {
    const results = constrainAssessment(
      output([
        result(criterionA, [{
          evidenceId,
          locator: "page 1",
          excerpt: "This text does not exist.",
        }]),
      ]),
      criteria,
      evidence,
    );

    expect(results[0].status).toBe("INCONCLUSIVE");
  });

  it("rejects evidence references with an empty locator", () => {
    const results = constrainAssessment(
      output([
        result(criterionA, [{
          evidenceId,
          locator: "   ",
          excerpt: "requested feature",
        }]),
      ]),
      criteria,
      evidence,
    );

    expect(results[0].status).toBe("INCONCLUSIVE");
  });

  it("keeps a valid evidence reference", () => {
    const results = constrainAssessment(
      output([result(criterionA)]),
      criteria,
      evidence,
    );

    expect(results[0].status).toBe("SUPPORTED");
    expect(results[0].evidence).toHaveLength(1);
  });

  it("rejects malformed assessment output", () => {
    expect(() =>
      constrainAssessment(
        {
          summary: "Invalid",
          results: [{
            criterionId: "not-a-uuid",
            status: "APPROVED",
          }],
        },
        criteria,
        evidence,
      ),
    ).toThrow();
  });
});
