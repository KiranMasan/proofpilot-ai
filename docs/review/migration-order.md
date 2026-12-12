# Migration order and data-safety review

Reviewed 2026-12-13 from the checked-in files only. No database was connected and no SQL was executed.

## Ordered migrations

| Order | Prisma migration | Operations | Data risk |
| --- | --- | --- | --- |
| 1 | `prisma/migrations/20261213000000_initial/migration.sql` | Creates 8 PostgreSQL enums, 13 application tables, indexes, and foreign keys. | Does not delete data. Fails if same-named schema objects already exist; reconcile before use on a non-empty schema. |
| 2 | `prisma/migrations/20261213010000_task_archive/migration.sql` | Adds nullable `Task.archivedAt`, adds `Task_workspaceId_archivedAt_updatedAt_idx`, adds nullable `Evidence.extractedText`. | Additive; existing rows receive `NULL` for new columns. No backfill or deletion. |
| 3 | `prisma/migrations/20261213020000_lock_down_public_tables/migration.sql` | Enables RLS on all 13 app tables, revokes `PUBLIC`, and conditionally revokes `anon` and `authenticated`. | Does not alter rows. Can interrupt clients that expect Data API access; this app is designed to access application tables through server Prisma. |

The migration provider is PostgreSQL in `prisma/migrations/migration_lock.toml`. `prisma7.config.ts` uses `DIRECT_URL` when present and otherwise falls back to `DATABASE_URL` for Prisma CLI operations.

## Coverage check

The schema has models for `User`, `Workspace`, `WorkspaceMember`, `Task`, `AcceptanceCriterion`, `Submission`, `Evidence`, `CriterionEvidence`, `VerificationRun`, `CriterionResult`, `ResultEvidence`, `Review`, and `AuditEvent`. The initial migration creates each; migration 2 adds the two later schema fields; migration 3's RLS list includes every final app table. All schema-declared primary keys, unique constraints, indexes, and direct foreign keys were found in the generated migration SQL.

Items not guaranteed by the current relational constraints:

- `CriterionResult.criterionId` is not constrained to a criterion from the same task/revision as its run's submission.
- `ResultEvidence.evidenceId` is not constrained to evidence from the same submission as the result's verification run.
- `Review.taskId`, `submissionId`, and `verificationRunId` are independent foreign keys; the database does not enforce that all three describe the same task/submission/run.
- `AuditEvent.taskId` can reference a task from another workspace despite the separate `workspaceId` foreign key.
- There is no database uniqueness rule preventing duplicate reviews for the same run under concurrent requests.

The API currently validates and scopes these relationships in its normal flows, but the database can store inconsistent cross-record references if code, a privileged connection, or future maintenance scripts bypass those checks. Consider composite constraints or transaction-level assertions before relying on the audit trail as a consistency boundary.

## RLS and roles

Migration 3 enables RLS and removes `PUBLIC`, `anon`, and `authenticated` grants. It creates **no application-table RLS policies**. This means Data API roles should not access these tables; it does not provide workspace-aware row access for a privileged Prisma connection. Supabase's `postgres` role is administrative and can bypass RLS. The app currently enforces workspace boundaries in Route Handler queries, so the runtime database credential and code review are part of the security boundary. Decide whether to retain this trusted server-only pattern or implement a non-owner role plus transaction-scoped RLS policies. Do not assume RLS is a second tenant boundary until verified with the exact runtime role.

## Separate Storage policy SQL

`docs/plan/supabase-storage-policies.sql` is not part of Prisma's migration list and must be applied separately. It defines a `SECURITY DEFINER` membership helper plus SELECT/INSERT/DELETE policies for `storage.objects`. The helper checks an active workspace membership. The policies currently hard-code `proofpilot-evidence`, while the app reads `SUPABASE_STORAGE_BUCKET`; a custom bucket name causes policy/app mismatch. Policy names use plain `CREATE POLICY`, so a partial run or second application errors with “already exists.” The INSERT policy checks membership and that path segment 3 is the user's Auth UUID, but does not validate a task exists in that workspace or enforce the app route's MIME/4 MiB limit. The DELETE policy checks uploader UUID but omits current workspace membership.

Before applying: confirm private bucket, fix the bucket ID and policy scope, configure bucket-level file size/MIME restrictions, then apply the SQL once in a controlled migration or reviewed dashboard SQL operation and test as two users. Do not make the bucket public.

## Destructive-operation scan

No `DROP`, `TRUNCATE`, `DELETE FROM`, table recreation, or cascading delete clause was found in the three Prisma migrations or Storage policy SQL. Foreign keys use `ON DELETE RESTRICT`; they use `ON UPDATE CASCADE`. The migrations do not reset or overwrite application rows. The initial migration can fail on existing objects, so this report does not authorize applying it to a project with an existing schema.

## Safe apply sequence after owner project setup

1. Confirm project identity and that the target is a newly created, empty, non-production project; otherwise inspect tables and data and reconcile first.
2. Back up any existing data before schema changes. No reset command is part of this runbook.
3. Configure local database URLs privately. Use the Supabase dashboard's copied connection strings; choose a runtime pooler appropriate for serverless use and a direct/session connection for migrations according to network support. The dashboard-generated pooler host/user must be copied exactly.
4. Inspect migration status and schema, then apply `prisma migrate deploy` once from this repository. Do not use `migrate reset` or `db push` on a project with data.
5. Verify migration status, table/index/RLS configuration, and application smoke tests before allowing real evidence.
6. Create/configure the private bucket and apply the reviewed Storage policies. Test upload/read/delete boundaries with two users and confirm signed URL expiry.

Steps 4–6 are future owner operations and were not performed by this audit.
