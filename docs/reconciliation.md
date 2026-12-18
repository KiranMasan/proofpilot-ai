# Evidence reconciliation

## Scope and trigger

`POST /api/evidence/reconcile` is authenticated, origin-checked, private/no-store, and processes at most one object per request so later sequential items do not wait under an already-running lease. The transaction may additionally recover one expired lease and terminalize one exhausted record. It reconciles only pending evidence uploaded by the caller. It is not an unattended background worker or a public endpoint.

The existing user-scoped Supabase session cannot safely read every workspace's pending objects. No service-role key or privileged background credential was added. A scheduled worker remains blocked until an owner selects and provisions a least-privilege identity with the needed database and private-Storage access.

## Claim and processing

The upload API marks newly reserved PENDING rows with a DB-time upload lease; reconciliation excludes rows with an unexpired upload lease. The worker claims one eligible PENDING row in a short Prisma transaction with `FOR UPDATE SKIP LOCKED`, a unique token, and PostgreSQL clock timestamps. The transaction commits before Storage calls. A five-minute lease bounds recovery; the endpoint declares `maxDuration = 60` seconds, which still requires host verification. A terminated request consumes its claimed attempt; later uploader-initiated reconciliation recovers the expired lease, and token fencing prevents stale finalization.

Expired upload and reconciliation leases are recovered with audit events. Downloaded Blob size is checked before copying; bytes are then checked for stored size, supported signature/MIME, bounded image/PDF structure, and SHA-256. Text and PDF extraction is attempted before successful finalization. Finalization, failure recording, and lease clearing require the same evidence, uploader, token, PENDING state, and an unexpired lease. Stale workers cannot overwrite a newer claim.

## Retries and terminal state

- Storage missing/unavailable outcomes use exponential backoff and at most five attempts.
- Hash, MIME, size, malformed file structure, or missing/malformed hash failures are terminal and set evidence to FAILED; objects are not deleted.
- A crashed final attempt is marked FAILED on the next reconciliation request after its lease expires.
- Retried transient errors become FAILED after the attempt limit. The response counts only rows whose transition was committed, and the audit category/detail match the stored failure reason.

The repository does not establish whether the Storage policy or database migrations have been applied to a target environment. No live Storage or concurrent PostgreSQL reconciliation test has been run. See [M-4 reconciliation notes](./plan/M4_RECONCILIATION.md).
