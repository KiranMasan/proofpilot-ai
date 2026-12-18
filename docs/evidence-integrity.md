# Evidence integrity

## Upload

The upload API acquires a global slot before reading the body, bounds multipart bytes, checks the file size, allowlisted MIME/signature, and bounded internal structure, and calculates SHA-256 from the actual bytes. It stores a PENDING evidence row with a database-time upload lease before the private Storage upload. A successful Storage operation is finalized as STORED only when the exact lease token is still current and unexpired; ambiguous outcomes remain PENDING for reconciliation.

The current maximum is 4 MiB per object, ten evidence objects per submission, and 8 MiB total per verification. Accepted types are PNG, JPEG, WEBP, PDF, TXT, and CSV.

## Before verification

The verifier checks Storage Blob size before copying bytes, rejects absent or malformed SHA-256, checks byte count and file signature against stored metadata, validates image decoding or PDF page structure within byte/pixel/page limits, recalculates SHA-256, and compares it before calling an AI provider. PDF parsing is bounded by a ten-second deadline and strict parser errors; timeout or invalid structure fails closed. Legacy nullable hashes are not fabricated or backfilled from metadata.

Text/PDF evidence must also have non-empty successful extraction before verification. Structurally valid image-only PDFs remain stored, but verification returns `EVIDENCE_NOT_EXTRACTED`; the PDF's visual content is not analyzed. Images uploaded as PNG/JPEG/WEBP are passed with their bytes after integrity validation; the model's visual citation remains advisory.

## Limits

The private bucket's size/type enforcement and Storage RLS are specified in [Storage policy SQL](./plan/supabase-storage-policies.sql), but the target bucket and applied policies have not been inspected. The upload policy binds the path's final segment to the active database lease token. Reconciliation checks the downloaded Blob's size before copying it into a byte array and permanently rejects oversized objects. Actual bucket enforcement remains a manual prerequisite.
