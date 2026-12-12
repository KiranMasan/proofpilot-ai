const MAX_EXTRACTED_CHARACTERS = 100_000;
const MAX_PDF_PAGES = 50;

export type AllowedEvidenceType = "image/png" | "image/jpeg" | "image/webp" | "application/pdf" | "text/plain" | "text/csv";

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
    loadingTask = pdfjs.getDocument({ data: bytes.slice(), disableFontFace: true, useSystemFonts: false, enableXfa: false });
    const document = await loadingTask.promise;
    if (document.numPages > MAX_PDF_PAGES) return null;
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
  } catch {
    return null;
  } finally {
    if (loadingTask) { try { await loadingTask.destroy(); } catch { /* parser teardown best effort */ } }
  }
}
