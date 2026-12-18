# M-4 Upload Concurrency

## Contract and source implementation

Exactly three permanent `UploadSlot` rows (IDs 1, 2, and 3) represent the global upload capacity. PostgreSQL atomically selects an available row with `FOR UPDATE SKIP LOCKED`. A partial unique index prevents duplicate active lease tokens. Runtime code has no direct table grants and no in-memory fallback.

The acquisition and release functions require the supplied user ID to match the trusted transaction-local `proofpilot_current_user_id()`. Release additionally matches slot ID and token. Stale requests cannot release a replacement token. A forward migration hardens the original proposal without rewriting migration history.

The upload handler acquires before reading/buffering the request body and holds the lease through upload and finalization. It returns 429 with `Retry-After: 120` when full and 503 if database acquisition fails. Explicit release runs in `finally`; failures log only a safe event code and slot ID, and lease expiration recovers abandoned slots.

## Lease duration

The upload route declares `maxDuration = 30` seconds and its lease is 120 seconds. This four-to-one margin is safe only if the deployed platform enforces the route duration. No deployment platform or hard runtime cap has been verified. If an upload continues past lease expiry, a new request can reclaim its slot while the old request remains active; token fencing prevents the old request from releasing the replacement lease but cannot preserve the global limit in this case. Verify a hard execution cap before deployment or approve a separately reviewed renewal-and-cancellation design.

## Not verified

No PostgreSQL instance was available for independent-session tests. Three simultaneous acquisitions, fourth-request rejection, `SKIP LOCKED`, effective ACLs, exact-token release, and expiry recovery are NOT VERIFIED against PostgreSQL.
