import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { deflateSync } from "node:zlib";
import sharp from "sharp";
import {
  extractEvidenceText,
  getVerifiedEvidenceType,
  validateEvidenceStructure,
  verifyEvidenceIntegrity,
} from "../../lib/evidence/files";

function makeMinimalPdf(pageCount = 1): Uint8Array {
  const pageIds = Array.from(
    { length: pageCount },
    (_, index) => `${index + 3} 0 R`,
  );
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Kids [${pageIds.join(" ")}] /Count ${pageCount} >>`,
    ...Array.from(
      { length: pageCount },
      () =>
        "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 10 10] /Resources << >> >>",
    ),
  ];
  let source = "%PDF-1.4\n";
  const offsets = [0];

  for (let index = 0; index < objects.length; index++) {
    offsets.push(new TextEncoder().encode(source).byteLength);
    source += `${index + 1} 0 obj\n${objects[index]}\nendobj\n`;
  }

  const xrefOffset = new TextEncoder().encode(source).byteLength;
  source += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  source += offsets
    .slice(1)
    .map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`)
    .join("");
  source += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;
  return new TextEncoder().encode(source);
}

function makeImageOnlyPdf(): Uint8Array {
  const imageData = deflateSync(Buffer.from([255, 0, 0]));
  const imageHeader = Buffer.from(
    `<< /Type /XObject /Subtype /Image /Width 1 /Height 1 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Length ${imageData.byteLength} /Filter /FlateDecode >>\nstream\n`,
  );
  const imageObject = Buffer.concat([
    imageHeader,
    imageData,
    Buffer.from("\nendstream"),
  ]);
  const content = Buffer.from("q 1 0 0 1 0 0 cm /Im0 Do Q");
  const contentObject = Buffer.concat([
    Buffer.from(`<< /Length ${content.byteLength} >>\nstream\n`),
    content,
    Buffer.from("\nendstream"),
  ]);
  const objects = [
    Buffer.from("<< /Type /Catalog /Pages 2 0 R >>"),
    Buffer.from("<< /Type /Pages /Kids [3 0 R] /Count 1 >>"),
    Buffer.from(
      "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 1 1] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>",
    ),
    imageObject,
    contentObject,
  ];

  let document = Buffer.from("%PDF-1.4\n");
  const offsets: number[] = [];

  for (let index = 0; index < objects.length; index++) {
    offsets.push(document.byteLength);
    document = Buffer.concat([
      document,
      Buffer.from(`${index + 1} 0 obj\n`),
      objects[index],
      Buffer.from("\nendobj\n"),
    ]);
  }

  const xrefOffset = document.byteLength;
  const xref = [
    `xref\n0 ${objects.length + 1}\n`,
    "0000000000 65535 f \n",
    ...offsets.map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`),
    `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`,
  ].join("");

  return new Uint8Array(Buffer.concat([document, Buffer.from(xref)]));
}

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

  it("decodes image content instead of trusting a matching signature", async () => {
    const png = await sharp({
      create: {
        width: 1,
        height: 1,
        channels: 3,
        background: { r: 1, g: 2, b: 3 },
      },
    })
      .png()
      .toBuffer();

    await expect(
      validateEvidenceStructure(png, "image/png"),
    ).resolves.toEqual({ ok: true });

    await expect(
      validateEvidenceStructure(
        new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        "image/png",
      ),
    ).resolves.toEqual({ ok: false, reason: "INVALID_STRUCTURE" });
  });

  it.each([
    { format: "jpeg" as const, type: "image/jpeg" as const },
    { format: "webp" as const, type: "image/webp" as const },
  ])("structurally decodes $format images", async ({ format, type }) => {
    const bytes = await sharp({
      create: {
        width: 2,
        height: 2,
        channels: 3,
        background: { r: 4, g: 5, b: 6 },
      },
    })
      .toFormat(format)
      .toBuffer();

    await expect(validateEvidenceStructure(bytes, type)).resolves.toEqual({
      ok: true,
    });
  });

  it("parses PDF page structure and rejects truncated PDF headers", async () => {
    await expect(
      validateEvidenceStructure(makeMinimalPdf(), "application/pdf"),
    ).resolves.toEqual({ ok: true });

    await expect(
      validateEvidenceStructure(
        new TextEncoder().encode("%PDF-1.7"),
        "application/pdf",
      ),
    ).resolves.toEqual({ ok: false, reason: "INVALID_STRUCTURE" });
  });

  it("accepts a structurally valid image-only PDF without extracting visual content", async () => {
    const pdf = makeImageOnlyPdf();

    await expect(
      validateEvidenceStructure(pdf, "application/pdf"),
    ).resolves.toEqual({ ok: true });
    await expect(
      extractEvidenceText(pdf, "application/pdf"),
    ).resolves.toBeNull();
  });

  it("accepts the PDF page limit and rejects malformed cross-reference data", async () => {
    await expect(
      validateEvidenceStructure(makeMinimalPdf(50), "application/pdf"),
    ).resolves.toEqual({ ok: true });

    const malformed = new TextDecoder()
      .decode(makeMinimalPdf())
      .replace(/\/Root 1 0 R/, "/Root 999 0 R");
    await expect(
      validateEvidenceStructure(
        new TextEncoder().encode(malformed),
        "application/pdf",
      ),
    ).resolves.toEqual({ ok: false, reason: "INVALID_STRUCTURE" });
  });

  it("rejects PDFs that exceed the page limit", async () => {
    await expect(
      validateEvidenceStructure(makeMinimalPdf(51), "application/pdf"),
    ).resolves.toEqual({ ok: false, reason: "INVALID_STRUCTURE" });
  });

  it("rejects structural validation input above the byte cap", async () => {
    await expect(
      validateEvidenceStructure(
        new Uint8Array(4 * 1024 * 1024 + 1),
        "text/plain",
      ),
    ).resolves.toEqual({ ok: false, reason: "FILE_TOO_LARGE" });
  });

  it("extracts UTF-8 text and does not invoke a parser for image files", async () => {
    const text = new TextEncoder().encode("Acceptance evidence");
    await expect(extractEvidenceText(text, "text/plain")).resolves.toBe("Acceptance evidence");
    const image = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
    await expect(extractEvidenceText(image, "image/png")).resolves.toBeNull();
  });

  it("verifies downloaded bytes against the stored SHA-256 and metadata", () => {
    const bytes = new TextEncoder().encode("Acceptance evidence");
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    expect(verifyEvidenceIntegrity(bytes, {
      sha256,
      fileSize: bytes.byteLength,
      mimeType: "text/plain",
    })).toEqual({ ok: true, sha256, type: "text/plain" });
  });

  it("rejects missing, malformed, mismatched, and wrong-size evidence", () => {
    const bytes = new TextEncoder().encode("Acceptance evidence");
    expect(verifyEvidenceIntegrity(bytes, { sha256: null, fileSize: bytes.byteLength, mimeType: "text/plain" }))
      .toEqual({ ok: false, reason: "MISSING_HASH" });
    expect(verifyEvidenceIntegrity(bytes, { sha256: "bad", fileSize: bytes.byteLength, mimeType: "text/plain" }))
      .toEqual({ ok: false, reason: "MALFORMED_HASH" });
    expect(verifyEvidenceIntegrity(bytes, { sha256: "0".repeat(64), fileSize: bytes.byteLength, mimeType: "text/plain" }))
      .toEqual({ ok: false, reason: "HASH_MISMATCH" });
    expect(verifyEvidenceIntegrity(bytes, { sha256: "0".repeat(64), fileSize: bytes.byteLength + 1, mimeType: "text/plain" }))
      .toEqual({ ok: false, reason: "SIZE_MISMATCH" });
  });
});
