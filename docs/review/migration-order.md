# Migration order and data-safety review

Reviewed 2026-12-17 from repository files only. No database was connected and no SQL was executed. This review does not establish which migrations, if any, have been applied to a database.

## Ordered Prisma migrations

| Order | Migration | Purpose and safety notes |
| --- | --- | --- |
| 1 | `20261213000000_initial` | Creates the PostgreSQL enums, application tables, indexes, and foreign keys. Fails if same-named objects already exist; do not apply blindly to a non-empty schema. |
| 2 | `20261213010000_task_archive` | Adds nullable task archive and evidence extraction fields. Additive. |
| 3 | `20261213020000_lock_down_public_tables` | Enables RLS and revokes direct public Data API access to application tables. |
| 4 | `20261213030000_workspace_scoped_runtime` | Preflights the restricted runtime role, defines workspace RLS policies and fixed-path helpers, validates related records, and protects evidence transitions. Requires owner-provisioned `proofpilot_runtime`. |
| 5 | `20261213040000_verification_attempts` | Adds positive per-submission verification attempt numbers and uniqueness. |
| 6 | `20261213050000_review_idempotency` | Adds review idempotency keys/request hashes and constraints. |
| 7 | `20261216000000_m4_integrity_slots_reconciliation` | Adds evidence reconciliation metadata, hash/size constraints, and three permanent upload-slot rows/functions. |
| 8 | `20261216010000_m4_slot_and_reconciliation_hardening` | Replaces slot functions so acquisition/release verify transaction-local identity; enforces slot lease consistency and unique tokens; reasserts restricted ACLs. |
| 9 | `20261216020000_evidence_insert_guard` | Restricts new evidence to PENDING rows for the current eligible submission and guards the same rule with a trigger. |
| 10 | `20261216030000_verification_idempotency` | Adds nullable request identity/hash fields for legacy compatibility, a format/consistency check, requester FK, and per-requester/submission idempotency uniqueness. |
| 11 | `20261217000000_evidence_upload_leases` | Adds DB-timed upload leases, a PENDING-only lease constraint, recovery index, and the scoped Evidence update policy needed for lease-fenced finalization. |
| 12 | `20261217010000_verification_run_execution_leases` | Adds DB-timed VerificationRun execution leases, a legacy-compatible lease constraint, and requires new run inserts to match the transaction-local authenticated requester. |
| 13 | `20261217020000_verification_rate_limit_index` | Adds an index for the database-backed rolling verification-start limit. |

This ordered list describes repository source, not a database migration history. The target database's applied state must be verified by an authorized operator before planning an upgrade. Preserve historical migration contents if they may have been applied; use forward migrations for later corrections. The current CLI config permits only the local `proofpilot_test` database. Execution leases can be taken over only after database-time expiry; completion is fenced by the exact unexpired token.

The lease migrations are not a zero-downtime compatibility guarantee for old application workers. A controlled deployment must pause/drain old upload and verification handlers before lease recovery is enabled, then apply the forward migrations and deploy the matching code. The old handlers do not honor the new token fences. Hosting execution limits must be verified before relying on lease-expiry takeover.

## Runtime security

Application queries must use `withAuthenticatedDatabase()` to set transaction-local `app.user_id` from the authenticated Supabase user. The runtime role is expected to be non-owner, `NOINHERIT`, `NOBYPASSRLS`, non-superuser, and narrowly granted. Effective grants, role memberships, RLS behavior, trigger ownership, and Supabase-managed role behavior need isolated PostgreSQL verification.

## Separate Storage policy SQL

`docs/plan/supabase-storage-policies.sql` is a separate proposed operator script, not a Prisma migration. This review did not inspect the target bucket or its applied policies. The script requires a private `proofpilot-evidence` bucket with a 4 MiB limit and the app MIME allowlist. It allows active workspace members to read STORED evidence, the uploader to read their own PENDING object for reconciliation, and an eligible uploader to insert the server-reserved PENDING object only when the path carries the exact active upload lease token. It provides no public access, object update, or deletion policy.

The script must be reviewed and applied separately by an authorized Supabase operator after the application schema exists. Test same-workspace, cross-workspace, pending upload/reconciliation, stored read, and denied write/delete behavior with separate users.

## Deployment constraint

`prisma7.config.ts` intentionally blocks remote migration targets. It accepts only `PROOFPILOT_LOCAL_MIGRATION_URL` on localhost port 5432 and database `proofpilot_test`. A separately reviewed owner-controlled production migration process is still required. Do not weaken the local guard or run migrations against a shared/production database from this task.
