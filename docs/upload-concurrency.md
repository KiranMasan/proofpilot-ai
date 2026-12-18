# Global upload concurrency

## Contract

The application reserves exactly three global upload slots across users and workspaces. Three permanent PostgreSQL rows have IDs 1, 2, and 3. Acquisition selects a free/expired row with `FOR UPDATE SKIP LOCKED`; there is no process-local or Redis fallback.

The acquisition and release functions require the supplied owner to equal `proofpilot_current_user_id()` from the transaction-local authenticated identity. Runtime code has no direct table access. A unique lease token is checked on release so stale requests cannot release a replacement lease.

## Request lifecycle

The evidence route acquires a slot before reading or buffering the request body and holds it through validation, database reservation, private Storage upload, extraction, and finalization. When no slot is available, it returns 429 with `Retry-After: 120`; database failure returns 503.

The route declares `maxDuration = 30` seconds and the lease is 120 seconds. That four-to-one margin is safe only when the deployed host enforces the declared hard execution limit. No deployment platform or runtime cap has been verified for this repository. If a request continues beyond 120 seconds, its expired slot can be reclaimed while the old request is still active; token fencing prevents stale release, but cannot preserve the global three-active-request limit in that case. A deployment must verify an equivalent hard cap or use a separately reviewed renewal-and-cancellation design.

Process termination leaves the slot leased until its database-time expiry. Normal completion attempts token-verified release. Release failures are logged without user or file data.

## Verification

Source tests cover order, responses, and lease behavior. Real PostgreSQL multi-session races, `SKIP LOCKED`, and effective role grants have not been tested. See [M-4 upload concurrency](./plan/M4_UPLOAD_CONCURRENCY.md).
