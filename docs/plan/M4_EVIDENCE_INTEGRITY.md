# M-4 Evidence Integrity

## Upload

Evidence metadata and a SHA-256 digest are created in the database before Storage upload. The digest is calculated from actual request bytes. Metadata identity and original file fields remain immutable by trigger and column privileges.

Existing nullable SHA-256 rows are not silently backfilled. The migration keeps the column nullable and adds a lowercase-hex format constraint for non-null values.

The PENDING row receives a database-time upload lease before the Storage call. Reconciliation excludes an unexpired lease; after process termination, the uploader can recover an expired lease. Storage finalization requires the exact token and an unexpired database-time lease. A superseded or expired upload cannot mark the row STORED.

The upload path checks signatures and MIME, then performs bounded image decoding (20 million pixel maximum) or PDF.js page parsing (50-page maximum) before reserving metadata or uploading. Text remains UTF-8 validated. These are format/integrity checks, not malware scanning.

## Pre-AI verification

Before provider execution, the verification route downloads each STORED object and validates:

- SHA-256 is present and 64 hexadecimal characters.
- Downloaded byte length equals stored `fileSize`.
- Total evidence size remains bounded.
- Actual file signature matches the stored MIME type.
- Image content decodes within the pixel cap, or PDF page structures parse within the page cap.
- Downloaded SHA-256 equals the normalized stored SHA-256.

Failure is fail-closed and no provider call is made.

## State model

- `PENDING` with an unexpired upload lease: upload request owns the in-progress reservation; reconciliation must not claim it.
- `PENDING` without a lease or with an expired lease: upload outcome is abandoned/ambiguous and uploader-scoped reconciliation may claim it.
- `STORED`: object accepted and integrity metadata available.
- `FAILED`: terminal upload/integrity failure or retry exhaustion; failure reason and audit event are recorded.
- `DELETED`: retained as an enum only; application code does not transition to it without a dedicated reviewed deletion design.
