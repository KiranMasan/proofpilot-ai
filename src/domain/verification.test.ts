import { describe, expect, it } from "vitest";
import { assessDemoCriteria, canApproveDemoResults } from "./verification";

describe("deterministic demo assessment", () => {
  it("links only evidence explicitly associated with the criterion", () => {
    const results = assessDemoCriteria(
      [{ id: "c1", title: "Screenshot", required: true }, { id: "c2", title: "Report", required: true }],
      [{ id: "e1", fileName: "screen.png", criterionIds: ["c1"] }],
    );

    expect(results[0].status).toBe("SUPPORTED");
    expect(results[0].evidenceIds).toEqual(["e1"]);
    expect(results[1].status).toBe("NOT_FOUND");
    expect(results[1].evidenceIds).toEqual([]);
  });

  it("never gives a confidence score or an automatic approval", () => {
    const criteria = [{ id: "c1", title: "Deliverable", required: true }];
    const results = assessDemoCriteria(criteria, [
      { id: "e1", fileName: "delivery.pdf", criterionIds: ["c1"] },
    ]);

    expect(results[0].confidence).toBeNull();
    expect(canApproveDemoResults(criteria, results)).toBe(true);
    expect(results[0].explanation).toContain("File contents were not assessed");
  });

  it("does not block approval for missing optional evidence", () => {
    const criteria = [{ id: "optional", title: "Optional", required: false }];
    expect(canApproveDemoResults(criteria, assessDemoCriteria(criteria, []))).toBe(true);
  });
});
