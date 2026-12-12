import { describe, expect, it } from "vitest";
import { canReadEvidence } from "./evidence-access";

describe("private evidence access", () => {
  it("permits only stored evidence within the authenticated workspace", () => {
    expect(canReadEvidence({ workspaceId: "workspace-a", uploadStatus: "STORED" }, "workspace-a")).toBe(true);
    expect(canReadEvidence({ workspaceId: "workspace-b", uploadStatus: "STORED" }, "workspace-a")).toBe(false);
    expect(canReadEvidence({ workspaceId: "workspace-a", uploadStatus: "PENDING" }, "workspace-a")).toBe(false);
  });
});
