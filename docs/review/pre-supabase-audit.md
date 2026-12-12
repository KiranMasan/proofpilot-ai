# Pre-Supabase integration audit

**Review date:** 2026-12-13  
**Baseline:** commit `9141a8b` (`Build authenticated evidence verification and free AI providers`), branch `main`. The working tree was clean at inspection.  
**Scope:** static review of the checked-in Prisma schema and SQL, auth/session code, task/evidence/verification/review routes, environment handling, and current automated test files. No database, Supabase project, provider endpoint, or deployment was contacted. No application behavior or migration was changed during this audit.

## Readiness decision

**Not ready for real user evidence yet.** The code is ready for a controlled setup exercise after the High/Medium findings in [security findings](security-findings.md) are addressed or consciously accepted. There is no evidence that a Supabase project exists or is connected. Do not apply migrations to an existing project until its schema and data are inspected and reconciled.

The checkpoint already exists as commit `9141a8b`; `git status` reported a clean tree. There is no connected Supabase project-management tool in this environment, so project creation and confirmation are blocked and must be completed by the owner in the Supabase dashboard. No passwords or API keys were read or included in this report.

## Migration audit

The ordered migration set is:

1. `prisma/migrations/20261213000000_initial/migration.sql` — creates the application enums, 13 tables, primary/unique/query indexes, and foreign keys.
2. `prisma/migrations/20261213010000_task_archive/migration.sql` — adds `Task.archivedAt`, an archive index, and `Evidence.extractedText`.
3. `prisma/migrations/20261213020000_lock_down_public_tables/migration.sql` — enables RLS and revokes public/Data API table privileges for all 13 application tables, conditionally revoking `anon` and `authenticated` when those roles exist.

`prisma/migrations/migration_lock.toml` identifies PostgreSQL. No duplicate migration names or conflicting table/column operations were found. The Prisma model inventory matches the final table inventory in the SQL after migration 2. Required foreign keys and indexes represented in the schema are present in the migration set. `npm run db:validate` passed before this audit; this is schema validation, not a live database comparison.

All three Prisma migrations are non-idempotent DDL in the normal Prisma sense: the initial migration uses ordinary `CREATE TYPE/TABLE/INDEX` and `ADD CONSTRAINT`; migration 2 uses ordinary `ADD COLUMN` and `CREATE INDEX`. Migration 3's `ENABLE ROW LEVEL SECURITY` and `REVOKE` operations are repeatable, but it is still tracked as a one-time migration. The separate Storage policy SQL uses `CREATE POLICY` without guards and is not safe to paste twice. No `DROP`, `TRUNCATE`, `DELETE FROM`, destructive table replacement, or `ON DELETE CASCADE` was found. Foreign keys use `ON DELETE RESTRICT`; the `ON UPDATE CASCADE` clauses do not delete rows.

The set is additive but is **not safe to apply blindly to a non-empty/existing schema**: the initial migration will fail on pre-existing objects with these names. It does not overwrite them, but an interrupted/manual partial setup will need reconciliation. The Storage SQL is separate from Prisma migration tracking. Details and apply order are in [migration-order.md](migration-order.md).

## Security review summary

Positive controls found:

- Supabase keys used by code are the public URL and anon key. No service-role/secret key is read by application code; the server client is marked `server-only`.
- Server identity checks use `supabase.auth.getUser()`. Proxy token refresh uses `getClaims()`, and protected APIs also authorize workspace membership; Proxy alone is not relied upon for authorization.
- Task, submission, activity, review, evidence upload, signed-download, and verification queries are workspace-scoped in the inspected handlers. Cross-workspace task lookups generally return non-disclosing not-found responses.
- Evidence storage paths are server-generated; the app checks file type against signature, bounds app-route file size, stores to Supabase Storage with the user's SSR client, and removes an uploaded object if its database write fails.
- Signed downloads require a signed-in member, `STORED` status, workspace match, and a 60-second URL. The response disables caching and referrer forwarding.
- Hosted AI requests run server-side; explicit hosted disclosure is checked before evidence download. Provider/model/mode and consent acknowledgement are recorded in verification/audit data. No provider key is returned by the provider-status route.
- Mutating application routes check trusted origin, and related task/review/audit updates use database transactions.

Findings requiring attention, including exact paths and severity, are enumerated in [security-findings.md](security-findings.md). Static inspection cannot verify live cookie attributes, Supabase Auth redirect configuration, Postgres grants/ownership, bucket privacy, actual RLS behavior, or the result of requests by two real users.

## Integration-test readiness

The repository currently has Vitest domain/provider tests and a Playwright local-demo workflow. It does **not** have live Supabase Auth, PostgreSQL, Storage, or authenticated-route integration tests. No live tests passed during this audit. [integration-test-plan.md](integration-test-plan.md) defines the fixture strategy, two-user isolation cases, migration checks, provider modes, and an opt-in hosted-provider gate.

For zero AI spend, use deterministic mode or a local Ollama instance for the first integration pass. Gemini/Groq smoke tests are opt-in, use synthetic text only, and may consume quota or incur charges depending on the account/model; they must not be run by default CI.

## Manual setup still required

1. Owner creates a Supabase project in the dashboard and confirms creation. This environment has no Supabase project-creation capability.
2. Owner records the project URL, anon key, database connection strings, and bucket settings only in local ignored `.env.local` or deployment secret settings. Never paste them into chat or commit them.
3. Confirm this is a new/empty project or obtain a schema/data inventory and backup before applying any migration. Use the exact sequence in [migration-order.md](migration-order.md); no migration or reset was run here.
4. Create the private evidence bucket and reconcile/fix the separate Storage policy SQL before applying it. Validate the app-specific 4 MiB and MIME limits at bucket level as well as in the route.
5. Decide and document the Postgres runtime role, its grants/RLS expectations, pooler mode, and connection limit before enabling the authenticated app.
6. Run the isolated integration suite in [integration-test-plan.md](integration-test-plan.md), then perform human-observed smoke checks with synthetic evidence. Keep the test project separate from any project containing user data.

## Commands and evidence

- `git status`: clean at baseline commit `9141a8b`.
- Read-only inspection of the Prisma schema, all three migration SQL files, migration lock, Storage policy SQL, auth and API handlers, `.gitignore`, `.env.example`, and docs listed in the audit request.
- No `migrate`, seed, reset, database connection, Supabase API call, file upload, real provider call, or deployment was performed.
- Unit/type/lint/build checks were not rerun because this audit made documentation-only changes; those checks are required after report changes per the request and will be run before handoff.
