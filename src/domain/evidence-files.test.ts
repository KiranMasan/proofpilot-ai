import { describe, expect, it } from "vitest";
import { extractEvidenceText, getVerifiedEvidenceType } from "../../lib/evidence/files";

describe("evidence file boundary", () => {
  it("requires the declared image type to match the file signature", () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    expect(getVerifiedEvidenceType(png, "image/png")).toBe("image/png");
    expect(getVerifiedEvidenceType(png, "image/jpeg")).toBeNull();
  });

  it("rejects invalid UTF-8 and binary data declared as text", () => {
    expect(getVerifiedEvidenceType(new Uint8Array([0xff, 0xfe]), "text/plain")).toBeNull();
    expect(getVerifiedEvidenceType(new Uint8Array([65, 0, 66]), "text/csv")).toBeNull();
  });

  it("extracts UTF-8 text and does not invoke a parser for image files", async () => {
    const text = new TextEncoder().encode("Acceptance evidence");
    await expect(extractEvidenceText(text, "text/plain")).resolves.toBe("Acceptance evidence");
    const image = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
    await expect(extractEvidenceText(image, "image/png")).resolves.toBeNull();
  });
});
