import { describe, expect, it } from "vitest";
import { verificationOutputSchema } from "../../lib/verification/contract";

describe("verification output contract", () => {
  it("accepts bounded result statuses and evidence references", () => {
    const value = {
      summary: "Evidence partially supports the criterion.",
      results: [{
        criterionId: "a59d1f7e-fac1-4a50-b54a-19dfb8e2b307",
        status: "PARTIALLY_SUPPORTED",
        explanation: "The attached evidence shows part of the expected state.",
        confidenceEstimate: 0.7,
        missingInformation: ["A second state is not visible."],
        suggestedAction: "Attach the remaining state.",
        evidence: [{ evidenceId: "d22a6817-5a89-42a8-88ca-c281db8cf58e", locator: "page 1", excerpt: "expected text" }],
      }],
    };
    expect(verificationOutputSchema.safeParse(value).success).toBe(true);
  });

  it("rejects out-of-range confidence and unsupported statuses", () => {
    const result = verificationOutputSchema.safeParse({
      summary: "Result", results: [{
        criterionId: "a59d1f7e-fac1-4a50-b54a-19dfb8e2b307", status: "VERIFIED", explanation: "Done",
        confidenceEstimate: 2, missingInformation: [], suggestedAction: "Approve", evidence: [],
      }],
    });
    expect(result.success).toBe(false);
  });

  it("does not allow an AI result to contain a human approval decision", () => {
    const result = verificationOutputSchema.safeParse({ summary: "Result", results: [], decision: "APPROVED" });
    expect(result.success).toBe(false);
  });
});
