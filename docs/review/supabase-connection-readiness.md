# Supabase connection readiness (read-only)

The dated notes below record prior repository-only reviews. They do not prove the current applied migration, role, bucket, or policy state of any target project; that state must be inspected by an authorized operator.

## Security-design follow-up (2026-12-13)

The earlier static audit correctly recorded that no runtime role or workspace RLS policy was defined **at that point**. The repository contains a reviewed proposal in [database-security-design.md](database-security-design.md) and the additive migration `20261213030000_workspace_scoped_runtime`. At the time of this dated review its application had not been established. The migration expects an owner-provisioned `proofpilot_runtime` and fails closed if it has admin/bypass attributes, memberships, or owns app tables/schema. No present-day target role or migration state is asserted here.

The application sets a verified Supabase user UUID transaction-locally for Prisma queries. The pending migration checks effective database/schema privileges, ownership, RLS coverage and policies before granting the dedicated role. The GUC is not JWT-authenticated at PostgreSQL: a holder of the runtime connection credential could forge it. Keep the credential server-only and treat the Next.js server as the trusted identity broker. A leaked runtime credential remains a security incident even with RLS enabled.

The Storage SQL requires the exact private `proofpilot-evidence` bucket, 4 MiB and MIME allowlist. Reads require a matching STORED row and active membership; upload requires a matching PENDING row created by the application after validation and the current unexpired upload lease token in the object path. No general browser INSERT, UPDATE, or DELETE policy exists. It fails if other anon/authenticated write policies remain and is transaction-wrapped. This repository review did not inspect the target bucket or applied policies.

**Date:** 2026-12-13
**Repository:** `C:\Users\DEVENDRA\OneDrive\Desktop\proofpilot-ai`
**Scope:** Static inspection and local repository hardening only. No Supabase connection, SQL execution, migration application, role/bucket creation, or deployment occurred during that review. It does not establish their current applied state.

## Project information available here

The owner says the Supabase project has been created. The repository/tool environment does not provide a Supabase dashboard connection, so the project, region, URL, public key and database URLs are not independently confirmed here. `.env.local` is locally configured with blank placeholders and `DEMO_MODE=true`; its values were not read or printed during this review. Keep credentials private.

Git checks: `.env.local` matches the `.env*` ignore rule in `.gitignore`; `git ls-files -- '.env*'` lists only `.env.example`. A path-only scan for common credential patterns found only a CI workflow Postgres URI with a loopback host, not a remote project credential. This is a targeted check, not a guarantee against every possible secret format. Working tree was clean before this report.

## 1. Environment-variable checklist

“Browser-visible” means Next.js may include the value in browser configuration/bundles or expose it by design. Other variables are server/build/tool configuration and must not be given a `NEXT_PUBLIC_` prefix.

| Variable | Required when | Purpose | Visibility |
| --- | --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Auth, or any Supabase Auth/Storage operation | Supabase project API URL | Browser-visible; not a secret. |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Auth, or any Supabase Auth/Storage operation | Public anon/publishable key used with the signed-in user's session | Browser-visible by design; safe only with correct Auth/Storage policies. It is not a service-role key. |
| `DATABASE_URL` | Persistent authenticated app/database use | Runtime `PrismaPg` connection string | Server-only; contains database credential. |
| `DIRECT_URL` | Strongly required for Prisma CLI migration inspection/application | Prisma CLI connection string; selected before `DATABASE_URL` by `prisma7.config.ts` | Server/CLI-only; contains database credential. If empty, config falls back to `DATABASE_URL`. |
| `SUPABASE_STORAGE_BUCKET` | Evidence upload, verification download, signed download | Storage bucket ID | Server-only config; bucket ID itself is not a secret. Current exact expected value: `proofpilot-evidence`. |
| `AI_PROVIDER` | Optional; defaults to `deterministic` | Selects `deterministic`, `gemini`, `groq`, or `ollama` | Server-only config; selected provider is returned to an authenticated UI by `/api/ai/provider`. |
| `GEMINI_API_KEY` | Only when `AI_PROVIDER=gemini` | Gemini credential | Server-only secret. |
| `GEMINI_MODEL` | Only when `AI_PROVIDER=gemini` | Configurable Gemini model identifier | Server-only config; model name is exposed to an authenticated UI as provider status. |
| `GROQ_API_KEY` | Only when `AI_PROVIDER=groq` | Groq credential | Server-only secret. |
| `GROQ_MODEL` | Only when `AI_PROVIDER=groq` | Configurable Groq model identifier | Server-only config; model name is exposed to an authenticated UI as provider status. |
| `OLLAMA_BASE_URL` | Optional for Ollama; defaults to `http://localhost:11434` | Local or remote Ollama endpoint | Server-only config. Remote endpoint means evidence is sent to that host. |
| `OLLAMA_MODEL` | Only when `AI_PROVIDER=ollama` | Configurable Ollama model identifier | Server-only config; model name is exposed to an authenticated UI as provider status. |
| `DEMO_MODE` | Optional | `true` forces browser-local demo; `false` selects authenticated homepage; unset defaults to demo outside production and authenticated mode in production | Server runtime config. |
| `MAX_UPLOAD_BYTES` | Optional; defaults to `4194304` | Per-file upload limit in bytes | Server runtime config. Code rejects configured values above 4 MiB. |
| `NEXT_PUBLIC_APP_URL` | Not required by current source | Placeholder in `.env.example`; no current code reads it. Auth confirmation redirect currently uses `window.location.origin`. | If used later, browser-visible. Currently unused. |
| `NODE_ENV` | Set by Next.js/tooling | Development/production behavior and Prisma logging/client reuse | Runtime/tool-managed; not a secret. |
| `CI` | Optional in Playwright configuration | Controls whether Playwright may reuse a running server | CI/tooling only. |
| `PLAYWRIGHT_CHANNEL` | Optional for local Playwright | Selects a locally installed browser channel | Local test tooling only. |

The above application variables are those present in `.env.example` and/or read from `process.env` in current source. No `SUPABASE_SERVICE_ROLE_KEY` is read or required. Do not add a service-role/secret key to browser configuration.

### `.env.local` and Prisma CLI loading

Next.js loads `.env.local` for the app. `prisma7.config.ts` imports `dotenv/config`, which loads `.env` by default; it does not itself select `.env.local`. Prisma 7 reads config values from the process environment. For Prisma commands using `.env.local`, start the Prisma CLI with Node's `--env-file=.env.local` as shown below, or export variables in the shell without printing them. [Prisma environment-variable guidance](https://www.prisma.io/docs/orm/v7/more/dev-environment/environment-variables)

## 2. Which URL each part uses

- **Runtime Prisma:** `lib/db/config.ts` reads `DATABASE_URL`; `lib/db/client.ts` passes it to `new PrismaPg({ connectionString })`. `DIRECT_URL` is not read by the app runtime.
- **Prisma CLI:** `prisma7.config.ts` selects `DIRECT_URL || DATABASE_URL`. Therefore, if `DIRECT_URL` is blank, migration-status commands fall back to whatever `DATABASE_URL` contains.
- **Recommended Supabase mode for this deployment shape:** Vercel/serverless runtime `DATABASE_URL` should use the dashboard-provided **Supavisor shared transaction pooler** connection. Copy its transaction-mode URL/host/username from Supabase Connect; the usual shared transaction port is 6543. Use the direct database URL on port 5432 for CLI when the machine can reach the project's direct endpoint. If the local network cannot reach its IPv6 direct endpoint, use Supavisor **session** mode (usually port 5432) for CLI/migration operations. Do not use transaction mode for Prisma migrations. Supabase's dashboard-generated connection string must be copied exactly; do not construct pooler hostnames or usernames manually. [Supabase connection modes](https://supabase.com/docs/guides/database/connecting-to-postgres)
- **Pool sizing blocker:** `PrismaPg` is constructed with only the URL. There is no explicit `pg` pool `max` or `connectionTimeoutMillis`; `pg` adapter defaults therefore apply per process. Before public/serverless use, configure a conservative per-instance pool and test it against Supabase limits. This report does not change that code.

## 3. `pgbouncer=true` in this exact project

The runtime uses Prisma 7.10.1 with `@prisma/adapter-pg`/`pg`, not Prisma's built-in query engine connection path. `PrismaPg` receives only the connection string; the adapter's `statementNameGenerator` is not set, and the installed adapter source passes an undefined query `name` by default, so it does not create/cache named prepared statements. In this exact runtime configuration, **`pgbouncer=true` is not required to disable Prisma named prepared statements and is not a pool-mode selector**. It is a Prisma-engine compatibility flag; do not rely on adding it to select transaction mode. The Supavisor host/port selects that mode. Current Prisma PgBouncer docs describe the flag for the query-engine prepared-statement case and distinguish direct CLI URLs; the driver-adapter connection pool comes from `pg`. [Prisma v7 PgBouncer guidance](https://www.prisma.io/docs/orm/v7/prisma-client/setup-and-configuration/databases-connections/pgbouncer) · [Prisma v7 driver adapters](https://www.prisma.io/docs/orm/v7/core-concepts/supported-databases/database-drivers)

Use the Supabase connection strings from the dashboard, and require encrypted transport per Supabase's current guidance. Do not append Prisma-only parameters without testing that the actual `pg` adapter consumes them. Current code does not explicitly enforce TLS options or pool limits; that is a readiness item.

## 4. Database role and RLS behavior

The application does **not** hard-code a PostgreSQL username or role. The username in `DATABASE_URL` is the runtime role; the username in `DIRECT_URL` is the Prisma CLI/migration role. No current connection values are available to identify either one.

Do not use the administrative `postgres` role as the runtime credential. The workspace-scoped runtime migration expects `proofpilot_runtime`, rejects bypass/admin/membership/ownership/effective CREATE conditions, verifies RLS on every app table, and installs active-workspace policies. These are source-level checks only; an authorized operator must inspect target migration state, actual role, and effective privileges in a dedicated test project before planning any application. Supabase documents the administrative role and RLS bypass distinctions in its [Postgres roles](https://supabase.com/docs/guides/database/postgres/roles) and [RLS](https://supabase.com/docs/guides/database/postgres/row-level-security) guides.

## 5. Supabase Data API use

Application-table access is through Prisma/PostgreSQL only. No Supabase `.from(table)` Data API calls were found. The Supabase client is used for Auth and Storage REST operations. The browser client is currently used by the login/register form for Auth; Storage upload/download operations use the server SSR client with the user's session.

## 6. Storage bucket, types, limits, and flow

- **Exact bucket ID:** `proofpilot-evidence` (`.env.example`; also hard-coded by the SQL policies). The app reads `SUPABASE_STORAGE_BUCKET`, so keep this exact ID until policy configuration is reconciled.
- **Privacy:** bucket must be private. The current code does not create or configure a bucket.
- **Accepted upload MIME types:** `image/png`, `image/jpeg`, `image/webp`, `application/pdf`, `text/plain`, `text/csv`. `lib/evidence/files.ts` compares image/PDF signatures with declared MIME and validates UTF-8 text; extension alone is not trusted.
- **Per-file maximum:** 4 MiB = 4,194,304 bytes by default. `MAX_UPLOAD_BYTES` may lower it; route rejects configured values above 4 MiB.
- **Submission cap:** 10 evidence objects and 8 MiB total per submission.
- **Upload:** authenticated `POST /api/tasks/:taskId/evidence` validates one multipart file and signature, then writes a PENDING evidence row with a random server-only path before uploading with the user's session. It marks the row STORED only after upload and task-state recheck; failure remains FAILED or referenced PENDING. No object deletion is performed or permitted.
- **Download:** authenticated `GET /api/evidence/:evidenceId/signed-url` verifies active workspace membership and `STORED` status, then redirects to a 60-second signed download URL. Storage RLS must also authorize the user's session.
- **Bucket settings to use:** private; maximum file size 4 MiB; allowed MIME list exactly as above. The aggregate 8 MiB and 10-file limits remain application-side. Supabase supports bucket-level size and type restrictions; set them in the bucket configuration as well as relying on API checks. [Supabase Storage file limits](https://supabase.com/docs/guides/storage/uploads/file-limits)

## 7. Current Storage SQL readiness

The revised script is prepared for controlled test-project review, not live-verified or applied. It asserts a private `proofpilot-evidence` bucket with exact MIME/size settings, checks Storage RLS, allows reads for active members with a matching STORED evidence row, and permits uploads only for a server-created PENDING row/path. It has no general INSERT, UPDATE, or DELETE policy and fails if unknown anon/authenticated policies remain. Run it only as Supabase SQL Editor `postgres`; it no longer requires that role to own `storage.objects`. It checks public-schema/helper privileges and uses a postgres-owned, fixed-path SECURITY DEFINER function bound to `auth.uid()` to inspect app metadata. Do not make the bucket public. Supabase documents the `postgres` policy-management privilege and Storage ownership split, but the script is not live-validated. [Supabase Storage access control](https://supabase.com/docs/guides/storage/security/access-control), [Supabase permissions](https://supabase.com/docs/guides/platform/permissions)

### Historical finding from initial audit (superseded)

**No. Do not apply it as written.** `docs/plan/supabase-storage-policies.sql`:

1. Hard-codes `proofpilot-evidence`, which must match the bucket ID.
2. Allows authenticated members to upload directly to arbitrary task path segments in their workspace and does not enforce the app's MIME or 4 MiB cap. Direct Storage calls can bypass the app route; add bucket restrictions and tighten policy/path authorization.
3. Lets a user delete objects whose third path segment is their Auth UID without checking that the user is still an active workspace member. This can remove evidence while database/audit history remains.
4. Uses non-idempotent `CREATE POLICY`; reapplication or partial setup can fail. It is separate from Prisma's migration history.

Review and revise these policies before applying. Do not make the bucket public. Supabase private-bucket operations are controlled by `storage.objects` RLS and short-lived signed URLs. [Supabase Storage access control](https://supabase.com/docs/guides/storage/security/access-control)

## 8. Safe read-only commands

Run these only after creating `.env.local` locally. They do not change schema or rows. Use a fresh PowerShell session so old shell variables do not override the file. Node 22 supports `--env-file`.

### Local schema validation (no connection)

```powershell
npm run db:validate
```

### Test runtime URL with a read-only `SELECT 1`

This uses `DATABASE_URL` and prints only a generic success/failure message, not the URL or error details:

```powershell
node --env-file=.env.local -e 'const {Client}=require("pg"); const c=new Client({connectionString:process.env.DATABASE_URL}); c.connect().then(()=>c.query("SELECT 1 AS ok")).then(r=>{if(r.rows[0]?.ok!==1) throw new Error(); console.log("DATABASE_URL: read-only SELECT 1 succeeded")}).catch(()=>{console.error("DATABASE_URL: connection failed (details suppressed)");process.exitCode=1}).finally(()=>c.end())'
```

### Inspect public tables/RLS and migration-table presence (read-only)

This uses `DIRECT_URL` when set, otherwise `DATABASE_URL`. It prints table names and RLS booleans, not credentials or row data:

```powershell
node --env-file=.env.local -e 'const {Client}=require("pg"); const c=new Client({connectionString:process.env.DIRECT_URL||process.env.DATABASE_URL}); (async()=>{try{await c.connect(); const r=await c.query("SELECT tablename, rowsecurity FROM pg_tables WHERE schemaname = $1 ORDER BY tablename",["public"]); for(const x of r.rows) console.log(x.tablename,"RLS="+x.rowsecurity); const m=await c.query("SELECT to_regclass($1) AS migration_table",["public._prisma_migrations"]); console.log("Prisma migration table:",m.rows[0].migration_table??"absent")}catch{console.error("Read-only inspection failed (details suppressed)");process.exitCode=1}finally{await c.end().catch(()=>{})}})()'
```

### Inspect Prisma migration state (read-only)

This runs Prisma through Node's environment-file loader so `.env.local` is visible. `prisma7.config.ts` selects `DIRECT_URL` first. Ensure it contains a direct/session-mode URL before running. `migrate status` reads migration state; it does not apply migrations.

```powershell
node --env-file=.env.local .\node_modules\prisma\build\index.js migrate status --config prisma7.config.ts
```

Do not run `migrate deploy`, `db push`, `migrate reset`, `migrate dev`, or SQL policy scripts during this read-only preparation.

## Exact setup checklist

1. In the Supabase dashboard, copy the Project URL and anon/public key; place them only in local `.env.local`. I could not retrieve or confirm them from this workspace.
2. Copy the runtime **Supavisor transaction-mode** connection URL into `DATABASE_URL` for Vercel/serverless. Keep the URL private. Review the adapter's per-instance pool limit before production.
3. Copy a **direct** database URL into `DIRECT_URL` for Prisma CLI when reachable; otherwise use Supavisor **session** mode from the dashboard. Never leave it blank for migration inspection, because config falls back to `DATABASE_URL`.
4. Keep `SUPABASE_STORAGE_BUCKET=proofpilot-evidence`; in a dedicated test project create it private with a 4 MiB limit and the six MIME types above. Review and apply the prepared Storage SQL only after role and migration state are confirmed.
5. Set `DEMO_MODE=false` to enter authenticated mode. Choose `AI_PROVIDER=deterministic` for zero API spend; hosted AI keys are optional and should remain unset unless intentionally testing them.
6. Run only the read-only commands above. Review the output locally before deciding whether a migration is safe. Do not send passwords, keys, connection URLs, or raw command output that includes them.

## Local checks for this report

- Under Node.js 22.15.0, `npm run typecheck`: passed.
- Under Node.js 22.15.0, `npm run lint`: passed.
- Under Node.js 22.15.0, `npx vitest run`: passed, 7 files / 41 tests. Security checks are static source checks, not live database or Storage integration tests.
- Under Node.js 22.15.0, `npm run db:validate`: passed; Prisma schema validation only.
- Under Node.js 22.15.0, `npm run build`: passed.
- `git diff --check`: passed. `.env.local` is ignored and not tracked; its contents were not read or changed.
- No Supabase connection, migration-state command, SQL, role/bucket setup, or deployment was executed.

## Unresolved security blockers

- Project URL/key/region/connection strings and actual runtime role/effective grants have not been independently confirmed.
- The target migration, role, bucket, and Storage-policy state are unknown from this repository-only review. No live RLS or Storage tests have run here.
- Ambiguous upload failures may leave referenced PENDING/FAILED objects for reconciliation; define that operational process before production use.
- Runtime database pool size/TLS settings are not explicit for serverless.
- Upload multipart parsing can buffer an oversized request before the file-size rejection; hosting/bucket limits need configuration.
- Workspace RLS, same-workspace access, cross-workspace denial, and Storage policy execution require live tests in the dedicated project.
- Review/verification concurrency and cross-record checks are addressed in source but remain unverified against PostgreSQL.
- No live connection, migration-state inspection, RLS test, Storage test, or two-user isolation test has been run.
