# M-4 Reconciliation

## Repository implementation

The authenticated reconciler claims at most one PENDING record for the current uploader for Storage processing per request in a short transaction. It can also terminalize one exhausted record and recover one expired worker lease in the same transaction. It uses `FOR UPDATE SKIP LOCKED`, a unique per-row token, and PostgreSQL clock timestamps; the transaction ends before Storage calls. The five-minute lease and endpoint `maxDuration = 60` bound work, subject to verification of the deployed host's hard execution limit.

The worker enforces a 4 MiB metadata-size limit, verifies actual size/MIME signature/SHA-256 and bounded file structure, performs text/PDF extraction, and finalizes only if the uploader, record, PENDING state, lease token, and unexpired database-clock lease still match. It excludes active upload leases and can recover expired upload or reconciliation leases; stale workers do not overwrite newer state. Normal upload finalization also clears any reconciliation lease acquired concurrently.

Transient missing/unavailable Storage outcomes use exponential backoff and at most five attempts. A missing/malformed hash, size/MIME mismatch, hash mismatch, or structurally invalid file is terminal and moves the row to FAILED without deleting the object. A crashed final attempt is terminalized by the next reconciliation request. The response counts only rows whose terminal or recovery transition was actually committed.

The Storage policy proposal allows the uploader to read only their own PENDING object for recovery; normal workspace reads remain limited to STORED evidence.

## Trigger and blockers

`POST /api/evidence/reconcile` is authenticated, origin-checked, private/no-store, and not an unattended public worker. It can only process the caller's own records. No broad service-role key or privileged background credential was added.

An unattended scheduler remains NOT IMPLEMENTED. It requires a reviewed least-privilege worker identity for cross-user database claims and matching private Storage reads. The target database's migration state and Storage policy state are unknown; no real PostgreSQL or Storage reconciliation test was performed.
