import { describe, expect, it } from "vitest";
import { canTransitionTask } from "./task-lifecycle";

describe("task lifecycle", () => {
  it("requires a draft to be published before assessment", () => {
    expect(canTransitionTask("DRAFT", "IN_PROGRESS")).toBe(true);
    expect(canTransitionTask("DRAFT", "UNDER_VERIFICATION")).toBe(false);
  });

  it("permits explicit review outcomes only after assessment", () => {
    expect(canTransitionTask("UNDER_VERIFICATION", "VERIFIED")).toBe(true);
    expect(canTransitionTask("UNDER_VERIFICATION", "NEEDS_CHANGES")).toBe(true);
    expect(canTransitionTask("IN_PROGRESS", "VERIFIED")).toBe(false);
  });

  it("makes verified and rejected records terminal", () => {
    expect(canTransitionTask("VERIFIED", "IN_PROGRESS")).toBe(false);
    expect(canTransitionTask("REJECTED", "VERIFIED")).toBe(false);
  });
});
