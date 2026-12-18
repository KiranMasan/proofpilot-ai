import { createHash } from "node:crypto";
import sharp from "sharp";

const MAX_EXTRACTED_CHARACTERS = 100_000;
const MAX_PDF_PAGES = 50;
const MAX_IMAGE_PIXELS = 20_000_000;
const PDF_PROCESSING_TIMEOUT_MS = 10_000;
export const MAX_EVIDENCE_BYTES = 4 * 1024 * 1024;

export type AllowedEvidenceType = "image/png" | "image/jpeg" | "image/webp" | "application/pdf" | "text/plain" | "text/csv";

async function withPdfProcessingTimeout<T>(
  operation: () => Promise<T>,
): Promise<T> {
  let timeout: ReturnType<typeof setTimeout> | undefined;

  try {
    return await Promise.race([
      operation(),
      new Promise<never>((_, reject) => {
        timeout = setTimeout(
          () => reject(new Error("PDF_PROCESSING_TIMEOUT")),
          PDF_PROCESSING_TIMEOUT_MS,
        );
      }),
    ]);
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}

export type EvidenceIntegrityResult =
  | { ok: true; sha256: string; type: AllowedEvidenceType }
  | { ok: false; reason: "MISSING_HASH" | "MALFORMED_HASH" | "HASH_MISMATCH" | "SIZE_MISMATCH" | "INVALID_MIME" };

export type EvidenceStructureResult =
  | { ok: true }
  | { ok: false; reason: "INVALID_STRUCTURE" | "FILE_TOO_LARGE" };

export async function validateEvidenceStructure(
  bytes: Uint8Array,
  type: AllowedEvidenceType,
): Promise<EvidenceStructureResult> {
  if (bytes.byteLength < 1 || bytes.byteLength > MAX_EVIDENCE_BYTES) {
    return { ok: false, reason: "FILE_TOO_LARGE" };
  }

  if (type === "text/plain" || type === "text/csv") {
    try {
      new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      return { ok: true };
    } catch {
      return { ok: false, reason: "INVALID_STRUCTURE" };
    }
  }

  if (type === "image/png" || type === "image/jpeg" || type === "image/webp") {
    try {
      const image = sharp(Buffer.from(bytes), {
        animated: false,
        failOn: "warning",
        limitInputPixels: MAX_IMAGE_PIXELS,
      });
      const metadata = await image.metadata();
      const expectedFormat = {
        "image/png": "png",
        "image/jpeg": "jpeg",
        "image/webp": "webp",
      }[type];

      if (
        metadata.format !== expectedFormat ||
        !metadata.width ||
        !metadata.height ||
        metadata.width * metadata.height > MAX_IMAGE_PIXELS ||
        (metadata.pages !== undefined && metadata.pages !== 1)
      ) {
        return { ok: false, reason: "INVALID_STRUCTURE" };
      }

      await image.resize({ width: 1, height: 1, fit: "inside" }).toBuffer();
      return { ok: true };
    } catch {
      return { ok: false, reason: "INVALID_STRUCTURE" };
    }
  }

  let loadingTask:
    | Awaited<
        ReturnType<
          typeof import("pdfjs-dist/legacy/build/pdf.mjs")["getDocument"]
        >
      >
    | undefined;

  try {
    const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
    const structureValid = await withPdfProcessingTimeout(async () => {
      loadingTask = pdfjs.getDocument({
        data: bytes.slice(),
        disableFontFace: true,
        useSystemFonts: false,
        enableXfa: false,
        maxImageSize: MAX_IMAGE_PIXELS,
        stopAtErrors: true,
      });
      const document = await loadingTask.promise;

      if (document.numPages < 1 || document.numPages > MAX_PDF_PAGES) {
        return false;
      }

      for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber++) {
        await document.getPage(pageNumber);
      }

      return true;
    });

    return structureValid
      ? { ok: true }
      : { ok: false, reason: "INVALID_STRUCTURE" };
  } catch {
    return { ok: false, reason: "INVALID_STRUCTURE" };
  } finally {
    if (loadingTask) {
      try {
        await loadingTask.destroy();
      } catch {
        // Parser teardown is best-effort after format validation.
      }
    }
  }
}

export function verifyEvidenceIntegrity(
  bytes: Uint8Array,
  stored: {
    sha256: string | null;
    fileSize: number;
    mimeType: string;
  },
): EvidenceIntegrityResult {
  if (!stored.sha256) {
    return { ok: false, reason: "MISSING_HASH" };
  }

  if (!/^[0-9a-fA-F]{64}$/.test(stored.sha256)) {
    return { ok: false, reason: "MALFORMED_HASH" };
  }

  if (!Number.isSafeInteger(stored.fileSize) || stored.fileSize < 1 || bytes.byteLength !== stored.fileSize) {
    return { ok: false, reason: "SIZE_MISMATCH" };
  }

  const type = getVerifiedEvidenceType(bytes, stored.mimeType);
  if (!type) {
    return { ok: false, reason: "INVALID_MIME" };
  }

  const sha256 = createHash("sha256").update(bytes).digest("hex");
  if (sha256 !== stored.sha256.toLowerCase()) {
    return { ok: false, reason: "HASH_MISMATCH" };
  }

  return { ok: true, sha256, type };
}

export function getVerifiedEvidenceType(bytes: Uint8Array, declaredType: string): AllowedEvidenceType | null {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) return declaredType === "image/png" ? "image/png" : null;
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return declaredType === "image/jpeg" ? "image/jpeg" : null;
  if (bytes.length >= 12 && new TextDecoder().decode(bytes.subarray(0, 4)) === "RIFF" && new TextDecoder().decode(bytes.subarray(8, 12)) === "WEBP") return declaredType === "image/webp" ? "image/webp" : null;
  if (bytes.length >= 5 && new TextDecoder().decode(bytes.subarray(0, 5)) === "%PDF-") return declaredType === "application/pdf" ? "application/pdf" : null;
  if (declaredType === "text/plain" || declaredType === "text/csv") {
    if (bytes.some((byte) => byte === 0 || (byte < 0x09) || (byte > 0x0d && byte < 0x20))) return null;
    try { new TextDecoder("utf-8", { fatal: true }).decode(bytes); return declaredType; }
    catch { return null; }
  }
  return null;
}

export async function extractEvidenceText(bytes: Uint8Array, type: AllowedEvidenceType): Promise<string | null> {
  if (type === "text/plain" || type === "text/csv") return new TextDecoder("utf-8", { fatal: true }).decode(bytes).slice(0, MAX_EXTRACTED_CHARACTERS);
  if (type !== "application/pdf") return null;
  let loadingTask: Awaited<ReturnType<typeof import("pdfjs-dist/legacy/build/pdf.mjs")["getDocument"]>> | undefined;
  try {
    const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
    const extractedText = await withPdfProcessingTimeout(async () => {
      loadingTask = pdfjs.getDocument({
        data: bytes.slice(),
        disableFontFace: true,
        useSystemFonts: false,
        enableXfa: false,
        maxImageSize: MAX_IMAGE_PIXELS,
        stopAtErrors: true,
      });
      const document = await loadingTask.promise;
      if (document.numPages < 1 || document.numPages > MAX_PDF_PAGES) return null;
      const pages: string[] = [];
      let total = 0;
      for (let pageNumber = 1; pageNumber <= document.numPages && total < MAX_EXTRACTED_CHARACTERS; pageNumber++) {
        const page = await document.getPage(pageNumber);
        const content = await page.getTextContent();
        const text = content.items.flatMap((item) => "str" in item ? [item.str] : []).join(" ");
        pages.push(text);
        total += text.length;
      }
      return pages.join("\n").slice(0, MAX_EXTRACTED_CHARACTERS);
    });
    return extractedText?.trim() ? extractedText : null;
  } catch {
    return null;
  } finally {
    if (loadingTask) { try { await loadingTask.destroy(); } catch { /* parser teardown best effort */ } }
  }
}
