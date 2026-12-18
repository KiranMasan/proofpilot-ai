# Supabase integration-test plan

## Final hardening follow-up

The implementation uses workspace-wide MVP authorization: any active member may access all records and evidence in that workspace; other workspaces are isolated. Uploads first create validated PENDING evidence metadata, then use the authenticated API's user-scoped Storage client. The Storage policy source requires the matching pending row/path and active upload lease token, and has no general write or delete access. Evidence status permits one `PENDING → STORED|FAILED` transition. The target database's migration and Storage policy state is unknown. Vitest in `src/domain/database-security.test.ts` is **static source checking only**; it does not prove PostgreSQL RLS, grants, Storage policy execution, or Auth integration.

Add these live scenarios to the disposable-project run before declaring tenant isolation ready:

| Area | Setup/action | Expected result |
| --- | --- | --- |
| Runtime role | Inspect `current_user`, role flags/memberships, database ownership, effective schema/table/function privileges, and all app-table RLS flags. Never print credentials. | Non-owner `proofpilot_runtime`, no admin/bypass/membership/DDL or dangerous PUBLIC grants; complete reviewed RLS coverage. |
| Same-workspace members | Authenticate A and B into one workspace. A creates a task and stored evidence; B reads task/activity/evidence through authenticated API routes. | Both active members can access workspace records by policy; this is intentional MVP behavior. |
| Cross-workspace isolation | Authenticate C in another workspace and try A/B task, activity, submission, verification, review, signed URL, and object paths. Disable a member and retry. | C and disabled members receive non-disclosing denial; no workspace record or object is accessible. |
| Application-mediated upload | Try direct Storage INSERT for arbitrary paths, absent/mismatched pending records, an ineligible task, wrong MIME and oversized files; then use the app API with valid synthetic evidence. | Arbitrary direct writes fail. Valid upload uses a committed PENDING row, server-generated unexposed path, bucket validation and active membership, then transitions once to STORED. |
| Download and deletion | Request signed URLs through the app for same-workspace, cross-workspace and pending/failed evidence; attempt direct Storage DELETE as uploader and another member. Test direct Storage read with a known path. | Only STORED evidence for active workspace members gets a short-lived signed URL; cross-workspace and non-STORED reads fail; DELETE is denied. App does not disclose object paths. |
| Upload failures/recovery | Simulate Storage rejection, timeout after request send, process termination after reservation, task-state change during upload, DB outage during final status update, and direct stale-path insert after lease expiry/takeover. Inspect rows and objects. | Active upload leases are not claimed. Expired upload leases recover through uploader-scoped reconciliation; stale upload finalization and Storage insert are denied after token/lease replacement. Ambiguous objects remain linked PENDING until reconciled. |
| Evidence immutability | Use runtime role to update a STORED evidence path/metadata/status or repeat a terminal transition; attempt Storage DELETE. | Database trigger rejects changes; runtime role has no delete grant and Storage has no delete policy. |
| Invalid relation references | Attempt criterion/evidence from another task, mismatched result/review links, and audit task/workspace mismatch. | Migration preflight rejects inconsistent existing rows without changing them; triggers reject invalid new writes. |
| Upload concurrency | Acquire slots from at least two independent users/sessions, race four requests, expire/reclaim leases, and concurrently allocate versions against one task. Exercise a request that outlives the declared 30-second route cap. | Exactly three global claims succeed; the fourth gets no slot; token-mismatched release cannot clear another lease. Verify the production host's hard runtime cap because the 120-second slot lease is not renewed. |
| Verification/review race | Pause provider response after RUNNING; race same-key/same-hash retries, same-key/different-hash requests, stale takeover, old-worker completion, review, and two review decisions. | One active run is claimed at a time; active retries return 202; different hashes conflict; expired runs are recoverable with one fenced owner; stale completion cannot replace newer results; completed results replay; RUNNING runs cannot be reviewed. |
| Verification-start rate limit | With one authenticated requester, issue ten distinct valid new idempotency keys inside one hour, then an eleventh; also race concurrent starts on different submissions and retry an active/completed key. | New starts are serialized and capped at ten per rolling hour with 429/Retry-After; active same-key replay remains 202 and completed replay remains 200 without consuming another start. Confirm database time and requester scoping. |
| Requester identity and legacy runs | Under `proofpilot_runtime`, insert a run with the current requester, another user's ID, and NULL; inspect existing legacy NULL rows. | Only new rows bound to the transaction-local requester can be inserted. Existing legacy rows remain readable and are not rewritten; NULL is not accepted for new API-created runs. |
| Structural file validation | Test valid and truncated PNG/JPEG/WebP, pixel-limit images, valid/image-only/corrupt/over-page-limit PDFs, PDFs that exceed the processing deadline, UTF-8 text, invalid UTF-8, and a Storage Blob whose reported size exceeds the cap. | Full image decode and PDF page parsing reject malformed content; dimensions/pages, parsing time and byte reads stay bounded; oversized Storage objects fail closed before copying to `Uint8Array`; image-only PDFs remain stored but are reported as not analyzed. |
| Least privilege | Attempt table DELETE, schema DDL, role creation, and direct function execution under runtime role. | Writes outside reviewed grants fail; security helper access is limited to RLS evaluation/runtime as designed. |

Use only synthetic data and an isolated project. Capture pass/fail and role facts without connection strings, tokens, or evidence contents. Do not convert a static source test result into a live test claim.

This is a preparation plan; **no live Supabase integration test has run or passed**. Run only against a dedicated, disposable test project. Never target production or a project containing evidence that must be preserved. Keep all credentials in ignored local `.env.local` or CI secret storage; never print them in test output.

## Test environments

### Deterministic CI

- Existing Vitest domain/adapter tests use fixtures and mocked provider `fetch`; retain these with no Supabase keys and no network calls.
- Add handler/service tests with mocked Supabase Auth, Prisma, and Storage for fast authorization/error coverage.
- Add an optional `test:integration` suite gated on explicit test-only connection variables. It must refuse to run if project/environment identity is production or if the dedicated test marker is absent.
- Do not place real user credentials or project secrets in `.env.example` or ordinary CI logs.

### Dedicated live Supabase project

1. Owner creates and confirms a new isolated project. The current environment has no connected project-creation control.
2. Configure URL/anon key and separate runtime/migration database URLs only in ignored `.env.local` or CI secret storage.
3. Inspect the new project's schema and migration status, then apply the reviewed migrations in [migration-order.md](migration-order.md) to this empty test project only. Do not reset it as a shortcut.
4. Create a private evidence bucket with the reviewed MIME and size restrictions. Apply the Storage policy SQL only after bucket ID/path rules are reconciled.
5. Use two test Auth accounts, User A and User B, and synthetic task/evidence content. Use a disposable test mailbox or an explicitly configured test confirmation flow. Do not disable confirmation in the challenge/demo project merely to simplify tests.
6. Cleanup only test-created rows/objects using the test application or a project known to be disposable. Preserve audit history during assertions; delete the entire dedicated project only through a separately intended owner action.

## Required scenarios

| Area | Setup/action | Expected result |
| --- | --- | --- |
| Registration | Register A and B; follow confirmation links when enabled. | One Auth identity per account; dashboard session established after confirmation/sign-in; no secrets in errors/logs. |
| Login | Valid and invalid credentials. | Valid session reaches dashboard; invalid credentials return a generic error. |
| Session restore | Reload and navigate after login; exercise token refresh in HTTPS. | Server `getUser()` still authenticates, Proxy refreshes cookies, expired/invalid tokens cannot access APIs. |
| Logout | POST logout, then revisit dashboard/API. | Session is cleared and protected endpoint returns unauthenticated/redirects. Cross-origin logout should be rejected after L-1 fix. |
| First workspace | First API/dashboard request for both users; include concurrent first requests. | Each user gets exactly one primary workspace and active membership; workspace IDs differ. |
| Workspace-wide access and isolation | A and B are active members in one workspace; C is in another. A creates task/evidence. B reads and acts on workspace records; C requests A's task/submission/evidence/activity IDs. | B can access A's workspace-shared data by design; C receives non-disclosing 404/403 and cannot read/change/archive/review it. |
| Task create/edit | Create a task and criteria; edit draft/allowed task and create a criteria revision. | Server validation applies; prior criteria/results remain historical; current view shows only current revision. |
| Submission/archive | Upload evidence, submit, archive; retry archive. | Submission version and audit event persist; archive is soft and history remains; task is excluded from normal active list. |
| Upload validation | Valid PNG/JPEG/WEBP/PDF/TXT/CSV; empty file, wrong signature/MIME, oversized/chunked multipart, multiple files, PDF > page limit, corrupt PDF, and arbitrary direct Storage INSERT. | Valid API upload creates PENDING metadata first, then STORED; invalid/direct arbitrary uploads fail. Failed/ambiguous attempts remain referenced PENDING/FAILED and are not readable. |
| Signed download and immutable storage | A or same-workspace B requests STORED evidence; C requests it; request pending/failed evidence; try Storage DELETE; wait >60 seconds and reuse URL. | Active workspace members can get short-lived URLs only for STORED rows; cross-workspace/non-STORED requests fail; Storage DELETE is denied. App responses never disclose object paths. |
| Deterministic verification | Configure `AI_PROVIDER=deterministic`; assess synthetic extracted text and image-only evidence. | Exact phrase behavior labeled `DEMO`; no network/provider call; image-only remains inconclusive; criterion citations point to submitted evidence; human review still required. |
| Ollama | Start local test model and configure an image-capable model only for image case. | Local run records provider/model/mode and validated output; timeout/unavailable path is inconclusive; local URL makes no hosted-consent prompt. Remote Ollama requires disclosure. |
| Gemini/Groq | **Opt-in only:** synthetic non-sensitive text, current eligible model, explicit hosted disclosure; run one request each. | Provider/model recorded; validated and grounded criterion results; quota/timeout/malformed responses remain failed/inconclusive; no auto-switch. This may use quota or incur cost depending on account and model. Never run by default CI. |
| Consent | Call hosted verification without consent, with false consent, and with true consent. | First two are rejected before Storage download or provider request; successful request writes consent acknowledgement in audit metadata. |
| Review | Complete run, request changes, resubmit/reverify, approve. Approve unresolved required criteria with/without override. Attempt review while retry is running and submit two concurrent review requests. | Explicit actor/time/submission/run recorded; unresolved required criterion needs a sufficiently long reason; in-progress run is not reviewable; only one decision wins. |
| Audit integrity | Perform each write action and compare response with task activity history; cross-workspace activity query; attempt mutation of audit endpoints/rows through app roles. | One event per successful mutation, none for rejected requests, no cross-workspace read; app has no audit edit/delete route. Document whether database-level tamper prevention is required. |
| Provider configuration | Missing key/model, unknown provider, 429, 5xx, timeout, malformed output. | Safe configuration/error state, bounded retry, no key/body in output/log, run status preserved, no silent paid/provider fallback. |

## Migration and Storage checks

- First inspect the dedicated test project's migration history; apply only the missing reviewed migrations to an empty test project and verify schema matches `prisma/schema.prisma`.
- Confirm every app table has RLS enabled and `anon`/`authenticated` table grants are revoked as intended. Verify Data API reads/writes deny access.
- Verify the actual Prisma runtime role and whether it bypasses RLS; do not infer from table flags.
- Verify private bucket settings, current bucket ID, SELECT policy, pending-row plus current unexpired upload lease token INSERT, absence of UPDATE/DELETE policies, MIME/size constraints, and direct arbitrary/stale upload rejection.
- Run the policy script only as Supabase `postgres` after checking its public-schema/helper privileges; confirm it works while `storage.objects` remains owned by `supabase_storage_admin`. Verify helper owner/search_path/row_security/EXECUTE ACL and that the script grants nothing to `proofpilot_runtime`.
- Test same-workspace reads, cross-workspace/disabled-member denial, signed URL expiry, and failure-state reconciliation. Direct reads of STORED objects require active workspace membership; PENDING-object reconciliation reads require the authenticated uploader. Paths must not be exposed by application responses.
- Do not run `migrate reset`, `db push`, `TRUNCATE`, or destructive cleanup against any shared or non-disposable project.

## Reporting

For each run, record command, date, tested project label (never project secrets), account roles A/B, test count, pass/fail, and any skipped hosted checks. State explicitly whether it was mocked, local Ollama, or live Supabase/provider. A passing mocked test is not a passing live integration test. Do not report successful setup until the relevant live test actually runs.

---

# Owner-reviewable isolated PostgreSQL 16 setup package

The package below is proposed content only. It has not been executed. No Docker resource, database, SQL statement, migration, or integration test is part of this read-only review.

## 1. Isolation architecture

For each run use one new PostgreSQL 16 container, one new Docker internal network, one newly created database, one run-specific name, and loopback-only port publishing. Do not reuse the existing PostgreSQL 18 Windows service, PostgreSQL 17 container, any named container, network, volume, or existing database.

Approved isolation identifiers:

- Container: `proofpilot-it-pg16-<32-lowercase-hex-run-id>`
- Network: `proofpilot-it-net-<32-lowercase-hex-run-id>`
- Database: `proofpilot_it_<32-lowercase-hex-run-id>`
- Host: `127.0.0.1`
- Port: an owner-selected loopback port other than `5432`
- Migration role: `proofpilot_migrator`
- Runtime role: `proofpilot_runtime`

Do not use a named volume or bind-mounted database directory. The container should use `--rm`. The read-only bootstrap-secret mount is the only bind mount. The secret file and run manifest must remain in a dedicated run directory outside the repository.

## 2. Immutable PostgreSQL 16 image verification

Do not pull, retag, build, prune, or update images. Do not use the mutable `postgres:16` tag in the eventual test-container command.

### Read-only metadata inspection

Before inspecting images or making any Docker change, the owner must verify the active context and endpoint using Docker Desktop's settings and approve the exact context name and local endpoint. Do not assume a context name such as `desktop-linux` proves the endpoint is local. Set both approved values below from that owner verification; placeholders must cause an immediate stop. `DOCKER_HOST` and `DOCKER_CONTEXT` must be unset. Only an approved local Docker Desktop named-pipe or Unix-socket endpoint is acceptable; reject SSH, TCP, remote, and all unrecognized endpoints. Run this read-only gate in the same PowerShell session immediately before each Docker command that inspects images or mutates resources:

```powershell
$approvedDockerContextName = "desktop-linux"
$approvedDockerEndpoint = "npipe:////./pipe/dockerDesktopLinuxEngine"
function Assert-ApprovedLocalDockerContext {
    if ($env:DOCKER_HOST -ne $null -or $env:DOCKER_CONTEXT -ne $null) {
        throw "Docker endpoint environment overrides are not allowed."
    }
    if ($approvedDockerContextName -like "__OWNER_*__" -or
        $approvedDockerEndpoint -like "__OWNER_*__" -or
        $approvedDockerEndpoint -match '(?i)^(tcp|ssh)://') {
        throw "An owner-approved local Docker Desktop context and endpoint are required."
    }

    $activeContext = docker context show
    if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace($activeContext)) {
        throw "Could not verify the active Docker context."
    }
    $activeContext = $activeContext.Trim()
    if ($activeContext -cne $approvedDockerContextName) {
        throw "The active Docker context does not match the owner-approved context."
    }

    $activeEndpoint = docker context inspect $activeContext --format '{{.Endpoints.docker.Host}}'
    if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace($activeEndpoint)) {
        throw "Could not verify the Docker endpoint."
    }
    $activeEndpoint = $activeEndpoint.Trim()
    if ($activeEndpoint -notmatch '(?i)^(npipe|unix)://' -or
        $activeEndpoint -cne $approvedDockerEndpoint) {
        throw "The Docker endpoint is not the exact owner-approved local endpoint."
    }
}

# This checks only the local Docker image store; it does not create or modify a resource.
Assert-ApprovedLocalDockerContext
$imageId = docker --context $approvedDockerContextName image inspect postgres:16 --format '{{.Id}}'
if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace($imageId)) {
    throw 'Cached PostgreSQL 16 image is absent.'
}
if ($imageId -notmatch '^sha256:[0-9a-f]{64}$') {
    throw 'Docker did not return a valid immutable SHA-256 image ID.'
}

Assert-ApprovedLocalDockerContext
$metaJson = docker --context $approvedDockerContextName image inspect $imageId --format '{{json .}}'
if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace($metaJson)) {
    throw 'Could not validate cached PostgreSQL image metadata.'
}

try {
    $imageMetadata = $metaJson | ConvertFrom-Json -ErrorAction Stop
}
catch {
    throw 'Docker returned invalid image metadata JSON.'
}

$repoTags = @($imageMetadata.RepoTags)
if ($repoTags -cnotcontains 'postgres:16') {
    throw 'The immutable image ID is not associated with the exact cached postgres:16 tag.'
}

Record only the run ID, owner-approved Docker context name and endpoint, host/container ports, exact image ID, container/network names, and test date in the run manifest. Never record passwords, environment values, connection URLs, or tokens. The tag and image metadata identify the cached candidate but do not by themselves prove the server binary is PostgreSQL 16.

### Optional binary-version verification

Only after explicit owner approval, an ephemeral `docker run --rm` can run the image's `postgres --version`. This **creates a temporary container**, even though it removes itself afterward. It is not read-only with respect to Docker resources and must not be done without separate approval:

```powershell
Assert-ApprovedLocalDockerContext
$version = docker --context $approvedDockerContextName run --rm --pull=never --network none `
    --entrypoint postgres $imageId --version
if ($LASTEXITCODE -ne 0 -or $version -notmatch 'postgres \(PostgreSQL\) 16\.') {
    throw 'Cached image is not the expected PostgreSQL 16 image.'
}
```

If that optional command is not approved, PostgreSQL 16 binary identity remains unverified and is a blocker for setup approval. Do not substitute a tag-only claim.

The eventual container command must use the exact immutable ID read above, not the tag:

```powershell
Assert-ApprovedLocalDockerContext
docker --context $approvedDockerContextName run --pull=never --detach --rm --name $container `
  --label "proofpilot.it.run=$runId" `
  --network $network `
  --publish "127.0.0.1:${selectedPort}:5432" `
  --mount "type=bind,source=$bootstrapPasswordFile,target=/run/secrets/bootstrap-password,readonly" `
  --env POSTGRES_USER=proofpilot_bootstrap `
  --env POSTGRES_DB=postgres `
  --env POSTGRES_PASSWORD_FILE=/run/secrets/bootstrap-password `
  $immutableImageId
```

## 3. Canonical provisioning SQL

This SQL is reviewed against migrations through `20261217020000`. Run it only in a newly created disposable container, with the bootstrap superuser, and never use the bootstrap role for Prisma migrations.

```sql
\set ON_ERROR_STOP on

CREATE ROLE proofpilot_migrator
  LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;

CREATE ROLE proofpilot_runtime
  LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;

CREATE ROLE anon
  NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;

CREATE ROLE authenticated
  NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;

CREATE ROLE service_role
  NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION BYPASSRLS;

CREATE ROLE proofpilot_probe
  LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;

-- :db_name is supplied only as a psql variable from the run-specific name.
SELECT format(
  'CREATE DATABASE %I OWNER proofpilot_migrator TEMPLATE template0 ENCODING %L',
  :'db_name',
  'UTF8'
) \gexec

SELECT format(
  'REVOKE ALL PRIVILEGES ON DATABASE %I FROM PUBLIC',
  :'db_name'
) \gexec

SELECT format(
  'GRANT CONNECT ON DATABASE %I TO proofpilot_migrator, proofpilot_runtime, proofpilot_probe',
  :'db_name'
) \gexec

\connect :db_name

GRANT USAGE, CREATE ON SCHEMA public TO proofpilot_migrator;

DO $provisioning_check$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_database d
    JOIN pg_roles r ON r.oid = d.datdba
    WHERE d.datname = current_database()
      AND r.rolname = 'proofpilot_migrator'
  ) THEN
    RAISE EXCEPTION 'Disposable database owner check failed';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_roles
    WHERE rolname = 'proofpilot_migrator' AND rolcanlogin
      AND NOT rolsuper AND NOT rolcreatedb AND NOT rolcreaterole
      AND NOT rolreplication AND NOT rolbypassrls AND NOT rolinherit
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_roles
    WHERE rolname = 'proofpilot_runtime' AND rolcanlogin
      AND NOT rolsuper AND NOT rolcreatedb AND NOT rolcreaterole
      AND NOT rolreplication AND NOT rolbypassrls AND NOT rolinherit
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_roles
    WHERE rolname = 'anon' AND NOT rolcanlogin AND NOT rolsuper
      AND NOT rolcreatedb AND NOT rolcreaterole AND NOT rolreplication
      AND NOT rolbypassrls AND NOT rolinherit
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_roles
    WHERE rolname = 'authenticated' AND NOT rolcanlogin AND NOT rolsuper
      AND NOT rolcreatedb AND NOT rolcreaterole AND NOT rolreplication
      AND NOT rolbypassrls AND NOT rolinherit
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_roles
    WHERE rolname = 'service_role' AND NOT rolcanlogin AND NOT rolsuper
      AND NOT rolcreatedb AND NOT rolcreaterole AND NOT rolreplication
      AND rolbypassrls AND NOT rolinherit
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_roles
    WHERE rolname = 'proofpilot_probe' AND rolcanlogin
      AND NOT rolsuper AND NOT rolcreatedb AND NOT rolcreaterole
      AND NOT rolreplication AND NOT rolbypassrls AND NOT rolinherit
  ) THEN
    RAISE EXCEPTION 'Disposable role attribute check failed';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_auth_members m
    JOIN pg_roles member_role ON member_role.oid = m.member
    JOIN pg_roles granted_role ON granted_role.oid = m.roleid
    WHERE member_role.rolname IN (
      'proofpilot_migrator', 'proofpilot_runtime', 'anon',
      'authenticated', 'service_role', 'proofpilot_probe'
    ) OR granted_role.rolname IN (
      'proofpilot_migrator', 'proofpilot_runtime', 'anon',
      'authenticated', 'service_role', 'proofpilot_probe'
    )
  ) THEN
    RAISE EXCEPTION 'Unexpected disposable role membership';
  END IF;

  IF pg_has_role('proofpilot_runtime', 'proofpilot_migrator', 'MEMBER')
     OR pg_has_role('proofpilot_runtime', 'proofpilot_migrator', 'USAGE') THEN
    RAISE EXCEPTION 'Runtime role can assume or inherit migration privileges';
  END IF;
  IF NOT has_database_privilege('proofpilot_migrator', current_database(), 'CREATE')
     OR has_database_privilege('proofpilot_runtime', current_database(), 'CREATE')
     OR has_database_privilege('anon', current_database(), 'CREATE')
     OR has_database_privilege('authenticated', current_database(), 'CREATE')
     OR has_database_privilege('service_role', current_database(), 'CREATE')
     OR has_database_privilege('proofpilot_probe', current_database(), 'CREATE') THEN
    RAISE EXCEPTION 'Disposable database CREATE privilege check failed';
  END IF;
  IF NOT has_schema_privilege('proofpilot_migrator', 'public', 'CREATE')
     OR has_schema_privilege('proofpilot_runtime', 'public', 'CREATE')
     OR has_schema_privilege('anon', 'public', 'CREATE')
     OR has_schema_privilege('authenticated', 'public', 'CREATE')
     OR has_schema_privilege('service_role', 'public', 'CREATE')
     OR has_schema_privilege('proofpilot_probe', 'public', 'CREATE') THEN
    RAISE EXCEPTION 'Disposable schema CREATE privilege check failed';
  END IF;

  IF NOT has_database_privilege('proofpilot_migrator', current_database(), 'CONNECT')
     OR NOT has_database_privilege('proofpilot_runtime', current_database(), 'CONNECT')
     OR NOT has_database_privilege('proofpilot_probe', current_database(), 'CONNECT')
     OR has_database_privilege('anon', current_database(), 'CONNECT')
     OR has_database_privilege('authenticated', current_database(), 'CONNECT')
     OR has_database_privilege('service_role', current_database(), 'CONNECT') THEN
    RAISE EXCEPTION 'Disposable database CONNECT privilege check failed';
  END IF;

  IF has_database_privilege('proofpilot_runtime', current_database(), 'TEMP')
     OR has_database_privilege('proofpilot_probe', current_database(), 'TEMP')
     OR has_database_privilege('anon', current_database(), 'TEMP')
     OR has_database_privilege('authenticated', current_database(), 'TEMP')
     OR has_database_privilege('service_role', current_database(), 'TEMP') THEN
    RAISE EXCEPTION 'Disposable database TEMP privilege check failed';
  END IF;
END;
$provisioning_check$;
```

This is the sole role/database provisioning sequence in the package. Save this exact block as `provisioning.sql` in the exact run directory, then run that file as shown in section 7; do not copy it into a second script or amend the SQL. It creates all six roles and the run-specific database. The role-attribute, membership, database-owner, database/schema `CREATE`, `CONNECT`, and `TEMP` assertions are part of this canonical execution. After it succeeds, set the three login-role passwords only through protected interactive `\password` prompts. Do not put passwords in SQL text or command arguments.

## 4. Role/preflight compatibility

| Role | LOGIN | SUPERUSER | CREATEDB | CREATEROLE | BYPASSRLS | Ownership | Membership | Purpose |
|---|---:|---:|---:|---:|---:|---|---|---|
| `proofpilot_bootstrap` | Yes | Yes | Superuser capability; do not rely on individual flag | Superuser capability; do not rely on individual flag | Superuser bypasses RLS | No application-object ownership; used only to create roles/database | No app-role memberships | Container bootstrap superuser; never runs Prisma migrations or app traffic |
| `proofpilot_migrator` | Yes | No | No | No | No | Owns the run-specific database and every application table through migration execution | None | Runs Prisma migrations and owns migration-created helpers |
| `proofpilot_runtime` | Yes | No | No | No | No | None, no database/schema/table/function ownership | None | Application Prisma role |
| `anon` | No | No | No | No | No | None | None | Exercises hosted-role absence of app grants |
| `authenticated` | No | No | No | No | No | None | None | Exercises hosted-role absence of app grants |
| `service_role` | No | No | No | No | Yes | None | None | Exercises the migration's conditional Supabase preflight |
| `proofpilot_probe` | Yes | No | No | No | No | None | None before controlled tests | Temporarily becomes `anon` or `authenticated` to test negative privileges |

The migration preflight at [`20261213030000_workspace_scoped_runtime/migration.sql`](/C:/Users/DEVENDRA/OneDrive/Desktop/proofpilot-ai/prisma/migrations/20261213030000_workspace_scoped_runtime/migration.sql:45) requires:

- A non-superuser migration executor.
- The executor owns every application table and no table has `FORCE ROW LEVEL SECURITY`.
- `proofpilot_runtime` exists, can log in, uses `NOINHERIT`, is not a superuser or BYPASSRLS role, and is not `CREATEDB`, `CREATEROLE`, or `REPLICATION`.
- `proofpilot_runtime` has no memberships.
- It owns no database/schema/local object.
- It has no effective database or application-schema `CREATE`.
- It has no public sequence privileges or destructive table privileges before migrations grant narrow privileges.
- `PUBLIC`, `anon`, and `authenticated` have no app-table privileges.
- `service_role`, if present, owns no app table, cannot assume the table owner role, and has no effective app-table privileges.
- Migration-created helpers do not already exist and are owned by the migration executor.

The provisioning SQL satisfies these requirements. It explicitly grants only `USAGE, CREATE` on `public` to `proofpilot_migrator`; this avoids depending on implicit `pg_database_owner` membership behavior for a `NOINHERIT` role. The migrator must retain schema `CREATE` and table ownership for migrations. It must not later grant membership or broad privileges to `proofpilot_runtime`.

Before migration 4 (the `20261213030000_workspace_scoped_runtime` migration), create no app-table grants for `proofpilot_runtime`, `anon`, `authenticated`, or `service_role`. The first two migrations create tables; migration 3 locks down public table access. Migration 4 checks the runtime preconditions, then creates the RLS helpers and grants the reviewed narrow privileges to `proofpilot_runtime`.

For controlled role tests, grant `proofpilot_probe` membership in `anon` or `authenticated` one role at a time, test, then revoke it. Do not grant that membership to `proofpilot_runtime`. Revoke all probe memberships before cleanup.

Run the following fail-closed zero-grant check after migration 2, then again after migration 3 (`20261213020000_lock_down_public_tables`) and before migration 4 (`20261213030000_workspace_scoped_runtime`). Migration 3 enables RLS and revokes public/hosted-role table grants but does not yet grant app-table privileges to runtime. Migration 4 itself is the authoritative preflight after migration 3: it checks its exact runtime and table conditions and then grants the runtime role its approved privileges. Do not rerun this zero-runtime-grant check after migration 4, because that would incorrectly reject the grants the migration intentionally adds. A successful result emits only the `DO` command tag; any missing table, unexpected owner, explicit `PUBLIC` ACL, or effective application-table privilege raises an exception. It supplements but does not weaken or replace migration preflights.

```sql
DO $application_acl_check$
DECLARE
  app_tables text[] := ARRAY[
    'User', 'Workspace', 'WorkspaceMember', 'Task', 'AcceptanceCriterion',
    'Submission', 'Evidence', 'CriterionEvidence', 'VerificationRun',
    'CriterionResult', 'ResultEvidence', 'Review', 'AuditEvent'
  ];
  principals text[] := ARRAY[
    'proofpilot_runtime', 'anon', 'authenticated',
    'service_role', 'proofpilot_probe'
  ];
  privileges text[] := ARRAY[
    'SELECT', 'INSERT', 'UPDATE', 'DELETE',
    'TRUNCATE', 'REFERENCES', 'TRIGGER'
  ];
  table_name text;
  principal_name text;
  privilege_name text;
  table_oid oid;
BEGIN
  FOREACH table_name IN ARRAY app_tables LOOP
    table_oid := to_regclass(format('public.%I', table_name));
    IF table_oid IS NULL THEN
      RAISE EXCEPTION 'Application-table check found a missing table';
    END IF;
    IF (SELECT c.relowner FROM pg_class c WHERE c.oid = table_oid)
       <> ('proofpilot_migrator'::regrole)::oid THEN
      RAISE EXCEPTION 'Application table has an unexpected owner';
    END IF;
    IF EXISTS (
      SELECT 1
      FROM pg_class c
      CROSS JOIN LATERAL aclexplode(
        COALESCE(c.relacl, acldefault('r', c.relowner))
      ) AS acl
      WHERE c.oid = table_oid
        AND acl.grantee = 0
    ) THEN
      RAISE EXCEPTION 'Application table has an explicit PUBLIC grant';
    END IF;

    FOREACH principal_name IN ARRAY principals LOOP
      FOREACH privilege_name IN ARRAY privileges LOOP
        IF has_table_privilege(
          principal_name,
          format('public.%I', table_name),
          privilege_name
        ) THEN
          RAISE EXCEPTION 'Unexpected application-table privilege';
        END IF;
      END LOOP;
    END LOOP;
  END LOOP;

  IF EXISTS (
    SELECT 1 FROM pg_database d
    WHERE d.datdba = ('proofpilot_runtime'::regrole)::oid
  ) OR EXISTS (
    SELECT 1 FROM pg_namespace n
    WHERE n.nspname NOT IN ('pg_catalog', 'information_schema')
      AND n.nspowner = ('proofpilot_runtime'::regrole)::oid
  ) OR EXISTS (
    SELECT 1
    FROM pg_shdepend sd
    WHERE sd.refclassid = 'pg_authid'::regclass
      AND sd.refobjid = ('proofpilot_runtime'::regrole)::oid
      AND sd.deptype = 'o'
      AND sd.dbid = (
        SELECT d.oid FROM pg_database d WHERE d.datname = current_database()
      )
  ) THEN
    RAISE EXCEPTION 'Runtime role owns a database, schema, or database-local object';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relkind = 'S'
      AND (
        has_sequence_privilege('proofpilot_runtime', c.oid, 'USAGE')
        OR has_sequence_privilege('proofpilot_runtime', c.oid, 'SELECT')
        OR has_sequence_privilege('proofpilot_runtime', c.oid, 'UPDATE')
      )
  ) THEN
    RAISE EXCEPTION 'Runtime role has an unexpected public sequence privilege';
  END IF;

  IF has_schema_privilege('proofpilot_runtime', 'public', 'CREATE')
     OR has_schema_privilege('anon', 'public', 'CREATE')
     OR has_schema_privilege('authenticated', 'public', 'CREATE')
     OR has_schema_privilege('service_role', 'public', 'CREATE')
     OR has_schema_privilege('proofpilot_probe', 'public', 'CREATE') THEN
    RAISE EXCEPTION 'Unexpected application-schema CREATE privilege';
  END IF;

  IF pg_has_role('proofpilot_runtime', 'proofpilot_migrator', 'MEMBER')
     OR pg_has_role('proofpilot_runtime', 'proofpilot_migrator', 'USAGE') THEN
    RAISE EXCEPTION 'Runtime role can assume or inherit migration privileges';
  END IF;
  IF EXISTS (
    SELECT 1
    FROM pg_auth_members m
    JOIN pg_roles member_role ON member_role.oid = m.member
    JOIN pg_roles granted_role ON granted_role.oid = m.roleid
    WHERE member_role.rolname IN (
      'proofpilot_migrator', 'proofpilot_runtime', 'anon',
      'authenticated', 'service_role', 'proofpilot_probe'
    ) OR granted_role.rolname IN (
      'proofpilot_migrator', 'proofpilot_runtime', 'anon',
      'authenticated', 'service_role', 'proofpilot_probe'
    )
  ) THEN
    RAISE EXCEPTION 'Unexpected disposable role membership';
  END IF;
END;
$application_acl_check$;
```

PostgreSQL 16 may grant `USAGE` on `public` to `PUBLIC` by default; `USAGE` alone is not table access and is not treated as `CREATE`. The checks specifically reject effective schema `CREATE` for runtime/hosted/probe roles. After migration 4, runtime receives the migration's reviewed narrow table/column grants; rerun the documented runtime-privilege matrix rather than expecting zero runtime table access. `service_role` must remain non-owner, have no app-table grants or memberships, and retain only the `BYPASSRLS` attribute required for the conditional preflight. `proofpilot_probe` is for negative privilege tests only; its temporary membership in `anon` or `authenticated` must be removed immediately after each test.

After migrations 1–13, run this separate fail-closed verifier using the bootstrap role for read-only inspection (never for migrations). First revoke any temporary `proofpilot_probe` membership. It checks the complete final ownership and role matrix without assuming runtime has zero privileges: the migration's own preflight remains authoritative for the intended grant baseline, while this verifier checks the narrow runtime table/column grants, the owner-only migration-history table, forbidden privileges, and exact function allowlist. It must not be used to change grants or bypass a migration preflight.

```sql
DO $final_role_privilege_check$
DECLARE
  app_tables text[] := ARRAY[
    'User', 'Workspace', 'WorkspaceMember', 'Task', 'AcceptanceCriterion',
    'Submission', 'Evidence', 'CriterionEvidence', 'VerificationRun',
    'CriterionResult', 'ResultEvidence', 'Review', 'AuditEvent', 'UploadSlot'
  ];
  restricted_roles text[] := ARRAY[
    'proofpilot_runtime', 'anon', 'authenticated',
    'service_role', 'proofpilot_probe'
  ];
  table_privileges text[] := ARRAY[
    'SELECT', 'INSERT', 'UPDATE', 'DELETE',
    'TRUNCATE', 'REFERENCES', 'TRIGGER'
  ];
  sequence_privileges text[] := ARRAY['USAGE', 'SELECT', 'UPDATE'];
  function_roles text[] := ARRAY[
    'anon', 'authenticated', 'service_role', 'proofpilot_probe'
  ];
  expected_function record;
  app_table text;
  role_name text;
  privilege_name text;
  object_oid oid;
  migration_table_oid oid;
  function_oid oid;
  function_owner oid;
  function_security_definer boolean;
  runtime_execute boolean;
  app_function_count integer;
  runtime_oid oid := ('proofpilot_runtime'::regrole)::oid;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_database d
    WHERE d.datname = current_database()
      AND d.datdba = ('proofpilot_migrator'::regrole)::oid
  ) THEN
    RAISE EXCEPTION 'Application database has an unexpected owner';
  END IF;
  IF EXISTS (
    SELECT 1
    FROM pg_database d
    CROSS JOIN LATERAL aclexplode(
      COALESCE(d.datacl, acldefault('d', d.datdba))
    ) acl
    WHERE d.datname = current_database()
      AND (
        acl.grantee = 0
        OR (
          acl.grantee <> d.datdba
          AND (
            acl.grantee NOT IN (
              runtime_oid,
              ('proofpilot_probe'::regrole)::oid
            )
            OR acl.privilege_type <> 'CONNECT'
            OR acl.is_grantable
          )
        )
      )
  ) THEN
    RAISE EXCEPTION 'Database ACL is outside the reviewed owner/runtime/probe allowlist';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_namespace n
    WHERE n.oid = 'public'::regnamespace
      AND n.nspowner IN (
        ('pg_database_owner'::regrole)::oid,
        ('proofpilot_migrator'::regrole)::oid
      )
  ) THEN
    RAISE EXCEPTION 'Public schema has an unexpected owner';
  END IF;
  IF EXISTS (
    SELECT 1
    FROM pg_namespace n
    WHERE n.nspname <> 'public'
      AND n.nspname <> 'information_schema'
      AND n.nspname !~ '^pg_'
  ) THEN
    RAISE EXCEPTION 'An unexpected application schema exists';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_roles
    WHERE rolname = 'proofpilot_migrator' AND rolcanlogin AND NOT rolsuper
      AND NOT rolcreatedb AND NOT rolcreaterole AND NOT rolreplication
      AND NOT rolbypassrls AND NOT rolinherit
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_roles
    WHERE rolname = 'proofpilot_runtime' AND rolcanlogin AND NOT rolsuper
      AND NOT rolcreatedb AND NOT rolcreaterole AND NOT rolreplication
      AND NOT rolbypassrls AND NOT rolinherit
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_roles
    WHERE rolname = 'anon' AND NOT rolcanlogin AND NOT rolsuper
      AND NOT rolcreatedb AND NOT rolcreaterole AND NOT rolreplication
      AND NOT rolbypassrls AND NOT rolinherit
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_roles
    WHERE rolname = 'authenticated' AND NOT rolcanlogin AND NOT rolsuper
      AND NOT rolcreatedb AND NOT rolcreaterole AND NOT rolreplication
      AND NOT rolbypassrls AND NOT rolinherit
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_roles
    WHERE rolname = 'service_role' AND NOT rolcanlogin AND NOT rolsuper
      AND NOT rolcreatedb AND NOT rolcreaterole AND NOT rolreplication
      AND rolbypassrls AND NOT rolinherit
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_roles
    WHERE rolname = 'proofpilot_probe' AND rolcanlogin AND NOT rolsuper
      AND NOT rolcreatedb AND NOT rolcreaterole AND NOT rolreplication
      AND NOT rolbypassrls AND NOT rolinherit
  ) THEN
    RAISE EXCEPTION 'Final disposable role attributes do not match the reviewed matrix';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_auth_members m
    JOIN pg_roles member_role ON member_role.oid = m.member
    JOIN pg_roles granted_role ON granted_role.oid = m.roleid
    WHERE member_role.rolname IN (
      'proofpilot_migrator', 'proofpilot_runtime', 'anon',
      'authenticated', 'service_role', 'proofpilot_probe'
    ) OR granted_role.rolname IN (
      'proofpilot_migrator', 'proofpilot_runtime', 'anon',
      'authenticated', 'service_role', 'proofpilot_probe'
    )
  ) THEN
    RAISE EXCEPTION 'Final disposable role membership is unexpected';
  END IF;
  IF pg_has_role('proofpilot_runtime', 'proofpilot_migrator', 'MEMBER')
     OR pg_has_role('proofpilot_runtime', 'proofpilot_migrator', 'USAGE') THEN
    RAISE EXCEPTION 'Runtime can inherit migration privileges';
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_database d
    JOIN pg_roles r ON r.oid = d.datdba
    WHERE r.rolname = ANY(restricted_roles)
  ) OR EXISTS (
    SELECT 1
    FROM pg_namespace n
    WHERE n.nspowner = ANY(ARRAY[
      ('proofpilot_runtime'::regrole)::oid,
      ('anon'::regrole)::oid,
      ('authenticated'::regrole)::oid,
      ('service_role'::regrole)::oid,
      ('proofpilot_probe'::regrole)::oid
    ])
  ) OR EXISTS (
    SELECT 1
    FROM pg_shdepend sd
    JOIN pg_roles r ON r.oid = sd.refobjid
    WHERE sd.refclassid = 'pg_authid'::regclass
      AND sd.deptype = 'o'
      AND sd.dbid = (
        SELECT d.oid FROM pg_database d WHERE d.datname = current_database()
      )
      AND r.rolname = ANY(restricted_roles)
  ) THEN
    RAISE EXCEPTION 'A non-migrator role owns a database, schema, or database-local object';
  END IF;

  IF NOT has_database_privilege('proofpilot_migrator', current_database(), 'CREATE')
     OR NOT has_database_privilege('proofpilot_runtime', current_database(), 'CONNECT')
     OR has_database_privilege('proofpilot_runtime', current_database(), 'CREATE')
     OR has_database_privilege('proofpilot_runtime', current_database(), 'TEMP')
     OR NOT has_database_privilege('proofpilot_probe', current_database(), 'CONNECT')
     OR has_database_privilege('proofpilot_probe', current_database(), 'CREATE')
     OR has_database_privilege('proofpilot_probe', current_database(), 'TEMP')
     OR has_database_privilege('anon', current_database(), 'CONNECT')
     OR has_database_privilege('anon', current_database(), 'CREATE')
     OR has_database_privilege('anon', current_database(), 'TEMP')
     OR has_database_privilege('authenticated', current_database(), 'CONNECT')
     OR has_database_privilege('authenticated', current_database(), 'CREATE')
     OR has_database_privilege('authenticated', current_database(), 'TEMP')
     OR has_database_privilege('service_role', current_database(), 'CONNECT')
     OR has_database_privilege('service_role', current_database(), 'CREATE')
     OR has_database_privilege('service_role', current_database(), 'TEMP') THEN
    RAISE EXCEPTION 'Final database privileges do not match the reviewed matrix';
  END IF;

  IF NOT has_schema_privilege('proofpilot_migrator', 'public', 'CREATE')
     OR has_schema_privilege('proofpilot_runtime', 'public', 'CREATE')
     OR has_schema_privilege('anon', 'public', 'CREATE')
     OR has_schema_privilege('authenticated', 'public', 'CREATE')
     OR has_schema_privilege('service_role', 'public', 'CREATE')
     OR has_schema_privilege('proofpilot_probe', 'public', 'CREATE')
     OR NOT has_schema_privilege('proofpilot_runtime', 'public', 'USAGE')
     OR EXISTS (
       SELECT 1
       FROM pg_namespace n
       CROSS JOIN LATERAL aclexplode(
         COALESCE(n.nspacl, acldefault('n', n.nspowner))
       ) acl
       WHERE n.oid = 'public'::regnamespace
         AND acl.grantee <> n.nspowner
         AND (
           acl.grantee NOT IN (
             0,
             runtime_oid,
             ('proofpilot_migrator'::regrole)::oid
           )
           OR (
             acl.grantee = 0
             AND acl.privilege_type <> 'USAGE'
           )
           OR (
             acl.grantee = runtime_oid
             AND acl.privilege_type <> 'USAGE'
           )
           OR (
             acl.grantee = ('proofpilot_migrator'::regrole)::oid
             AND acl.privilege_type NOT IN ('USAGE', 'CREATE')
           )
           OR acl.is_grantable
         )
     )
     THEN
    RAISE EXCEPTION 'Final public-schema privileges are outside the reviewed allowlist';
  END IF;

  FOREACH app_table IN ARRAY app_tables LOOP
    object_oid := to_regclass(format('public.%I', app_table));
    IF object_oid IS NULL OR NOT EXISTS (
      SELECT 1 FROM pg_class c
      WHERE c.oid = object_oid
        AND c.relowner = ('proofpilot_migrator'::regrole)::oid
        AND (
          (app_table = 'UploadSlot' AND NOT c.relrowsecurity)
          OR (app_table <> 'UploadSlot' AND c.relrowsecurity)
        )
        AND NOT c.relforcerowsecurity
    ) THEN
      RAISE EXCEPTION 'Application table is missing or has unexpected ownership/RLS state';
    END IF;
    IF EXISTS (
      SELECT 1
      FROM pg_class c
      CROSS JOIN LATERAL aclexplode(
        COALESCE(c.relacl, acldefault('r', c.relowner))
      ) acl
      WHERE c.oid = object_oid
        AND acl.grantee = 0
    ) THEN
      RAISE EXCEPTION 'PUBLIC has an application-table privilege';
    END IF;
    IF EXISTS (
      SELECT 1
      FROM pg_class c
      CROSS JOIN LATERAL aclexplode(
        COALESCE(c.relacl, acldefault('r', c.relowner))
      ) acl
      WHERE c.oid = object_oid
        AND acl.grantee <> c.relowner
        AND (
          acl.grantee <> runtime_oid
          OR acl.is_grantable
        )
    ) THEN
      RAISE EXCEPTION 'Application-table ACL is outside the owner/runtime allowlist';
    END IF;

    FOREACH role_name IN ARRAY ARRAY[
      'anon', 'authenticated', 'service_role', 'proofpilot_probe'
    ] LOOP
      FOREACH privilege_name IN ARRAY table_privileges LOOP
        IF has_table_privilege(role_name, object_oid, privilege_name) THEN
          RAISE EXCEPTION 'A restricted role has an application-table privilege';
        END IF;
      END LOOP;
    END LOOP;

    IF app_table = 'UploadSlot' THEN
      IF EXISTS (
        SELECT 1
        FROM unnest(table_privileges) AS p(privilege_name)
        WHERE has_table_privilege('proofpilot_runtime', object_oid, p.privilege_name)
      ) THEN
        RAISE EXCEPTION 'Runtime has an unexpected UploadSlot table privilege';
      END IF;
    ELSIF NOT has_table_privilege('proofpilot_runtime', object_oid, 'SELECT')
       OR NOT has_table_privilege('proofpilot_runtime', object_oid, 'INSERT') THEN
      RAISE EXCEPTION 'Runtime is missing an expected application-table privilege';
    END IF;

    IF has_table_privilege('proofpilot_runtime', object_oid, 'DELETE')
       OR has_table_privilege('proofpilot_runtime', object_oid, 'TRUNCATE')
       OR has_table_privilege('proofpilot_runtime', object_oid, 'REFERENCES')
       OR has_table_privilege('proofpilot_runtime', object_oid, 'TRIGGER')
       OR has_table_privilege('proofpilot_runtime', object_oid, 'UPDATE') THEN
      RAISE EXCEPTION 'Runtime has a forbidden application-table privilege';
    END IF;

    IF EXISTS (
      SELECT 1
      FROM pg_attribute a
      CROSS JOIN LATERAL aclexplode(a.attacl) acl
      WHERE a.attrelid = object_oid
        AND a.attnum > 0
        AND NOT a.attisdropped
        AND (
          acl.grantee = 0
          OR (
            acl.grantee <> (
              SELECT c.relowner FROM pg_class c WHERE c.oid = object_oid
            )
            AND acl.grantee <> runtime_oid
          )
          OR EXISTS (
            SELECT 1 FROM pg_roles r
            WHERE r.oid = acl.grantee AND r.rolname = ANY(restricted_roles)
          )
          OR (
            acl.grantee = runtime_oid
            AND (
              acl.is_grantable
              OR acl.privilege_type <> 'UPDATE'
              OR NOT (
                (app_table = 'User' AND a.attname IN ('email', 'displayName', 'updatedAt'))
                OR (app_table = 'Task' AND a.attname IN (
                  'title', 'description', 'objective', 'status', 'priority',
                  'dueDate', 'currentRevision', 'archivedAt', 'updatedAt'
                ))
                OR (app_table = 'VerificationRun' AND a.attname IN (
                  'status', 'summary', 'errorCode', 'completedAt',
                  'executionLeaseToken', 'executionLeaseExpiresAt'
                ))
                OR (app_table = 'Evidence' AND a.attname IN (
                  'uploadStatus', 'extractionStatus', 'extractedText',
                  'uploadLeaseToken', 'uploadLeaseExpiresAt',
                  'reconciliationLeaseToken', 'reconciliationLeaseExpiresAt',
                  'reconciliationAttempts', 'nextReconciliationAt',
                  'lastReconciliationError'
                ))
              )
            )
          )
        )
    ) THEN
      RAISE EXCEPTION 'Application column privileges exceed the reviewed allowlist';
    END IF;
  END LOOP;

  migration_table_oid := to_regclass('public."_prisma_migrations"');
  IF migration_table_oid IS NULL OR NOT EXISTS (
    SELECT 1
    FROM pg_class c
    WHERE c.oid = migration_table_oid
      AND c.relkind = 'r'
      AND c.relowner = ('proofpilot_migrator'::regrole)::oid
  ) THEN
    RAISE EXCEPTION 'Prisma migration history table is missing or has unexpected ownership';
  END IF;
  IF EXISTS (
    SELECT 1
    FROM pg_class c
    CROSS JOIN LATERAL aclexplode(
      COALESCE(c.relacl, acldefault('r', c.relowner))
    ) acl
    WHERE c.oid = migration_table_oid
      AND acl.grantee <> c.relowner
  ) THEN
    RAISE EXCEPTION 'Prisma migration history table has a non-owner grant';
  END IF;

  IF (
    SELECT count(*)
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
  ) <> cardinality(app_tables) + 1 THEN
    RAISE EXCEPTION 'Public schema contains an unexpected application table set';
  END IF;

  FOR object_oid IN
    SELECT c.oid
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind = 'S'
  LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_class c
      WHERE c.oid = object_oid
        AND c.relowner = ('proofpilot_migrator'::regrole)::oid
    ) THEN
      RAISE EXCEPTION 'Public sequence has an unexpected owner';
    END IF;
    IF EXISTS (
      SELECT 1
      FROM pg_class c
      CROSS JOIN LATERAL aclexplode(
        COALESCE(c.relacl, acldefault('S', c.relowner))
      ) acl
      WHERE c.oid = object_oid AND acl.grantee = 0
    ) THEN
      RAISE EXCEPTION 'PUBLIC has a public-sequence privilege';
    END IF;
    IF EXISTS (
      SELECT 1
      FROM pg_class c
      CROSS JOIN LATERAL aclexplode(
        COALESCE(c.relacl, acldefault('S', c.relowner))
      ) acl
      WHERE c.oid = object_oid
        AND acl.grantee <> c.relowner
        AND acl.is_grantable
    ) THEN
      RAISE EXCEPTION 'A public-sequence grant option is unexpected';
    END IF;
    FOREACH role_name IN ARRAY restricted_roles LOOP
      FOREACH privilege_name IN ARRAY sequence_privileges LOOP
        IF has_sequence_privilege(role_name, object_oid, privilege_name) THEN
          RAISE EXCEPTION 'A restricted role has a public-sequence privilege';
        END IF;
      END LOOP;
    END LOOP;
  END LOOP;

  IF EXISTS (
    SELECT 1
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind = 'S'
  ) THEN
    RAISE EXCEPTION 'Current UUID-based application schema unexpectedly contains a sequence';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM (VALUES
      ('User', 'email'), ('User', 'displayName'), ('User', 'updatedAt'),
      ('Task', 'title'), ('Task', 'description'), ('Task', 'objective'),
      ('Task', 'status'), ('Task', 'priority'), ('Task', 'dueDate'),
      ('Task', 'currentRevision'), ('Task', 'archivedAt'), ('Task', 'updatedAt'),
      ('VerificationRun', 'status'), ('VerificationRun', 'summary'),
      ('VerificationRun', 'errorCode'), ('VerificationRun', 'completedAt'),
      ('VerificationRun', 'executionLeaseToken'),
      ('VerificationRun', 'executionLeaseExpiresAt'),
      ('Evidence', 'uploadStatus'), ('Evidence', 'extractionStatus'),
      ('Evidence', 'extractedText'), ('Evidence', 'uploadLeaseToken'),
      ('Evidence', 'uploadLeaseExpiresAt'), ('Evidence', 'reconciliationLeaseToken'),
      ('Evidence', 'reconciliationLeaseExpiresAt'),
      ('Evidence', 'reconciliationAttempts'), ('Evidence', 'nextReconciliationAt'),
      ('Evidence', 'lastReconciliationError')
    ) AS expected(table_name, column_name)
    WHERE NOT has_column_privilege(
      'proofpilot_runtime',
      format('public.%I', expected.table_name),
      expected.column_name,
      'UPDATE'
    )
  ) THEN
    RAISE EXCEPTION 'Runtime is missing an expected narrow UPDATE column grant';
  END IF;

  FOR expected_function IN SELECT * FROM (VALUES
    ('public.proofpilot_current_user_id()', false, true),
    ('public.proofpilot_is_workspace_member(uuid)', true, true),
    ('public.proofpilot_is_workspace_creator(uuid)', true, true),
    ('public.proofpilot_can_access_task(uuid)', true, true),
    ('public.proofpilot_can_access_submission(uuid)', true, true),
    ('public.proofpilot_can_access_criterion(uuid)', true, true),
    ('public.proofpilot_can_access_evidence(uuid)', true, true),
    ('public.proofpilot_can_access_run(uuid)', true, true),
    ('public.proofpilot_can_access_result(uuid)', true, true),
    ('public.proofpilot_validate_criterion_evidence()', false, false),
    ('public.proofpilot_validate_criterion_result()', false, false),
    ('public.proofpilot_validate_result_evidence()', false, false),
    ('public.proofpilot_validate_review_links()', false, false),
    ('public.proofpilot_validate_audit_task()', false, false),
    ('public.proofpilot_validate_evidence_transition()', false, false),
    ('public.proofpilot_acquire_upload_slot(uuid,uuid,integer)', true, true),
    ('public.proofpilot_release_upload_slot(integer,uuid,uuid)', true, true)
  ) AS expected(signature, security_definer, runtime_can_execute)
  LOOP
    function_oid := to_regprocedure(expected.signature)::oid;
    SELECT p.proowner, p.prosecdef
      INTO function_owner, function_security_definer
      FROM pg_proc p
      WHERE p.oid = function_oid;
    IF function_oid IS NULL
       OR function_owner <> ('proofpilot_migrator'::regrole)::oid
       OR function_security_definer IS DISTINCT FROM expected.security_definer THEN
      RAISE EXCEPTION 'Application helper function ownership or SECURITY DEFINER mode is unexpected';
    END IF;
    runtime_execute := has_function_privilege(
      'proofpilot_runtime', function_oid, 'EXECUTE'
    );
    IF runtime_execute IS DISTINCT FROM expected.runtime_can_execute THEN
      RAISE EXCEPTION 'Runtime function EXECUTE privilege is outside the allowlist';
    END IF;
    IF EXISTS (
      SELECT 1
      FROM pg_proc p
      CROSS JOIN LATERAL aclexplode(
        COALESCE(p.proacl, acldefault('f', p.proowner))
      ) acl
      WHERE p.oid = function_oid
        AND acl.grantee = 0
        AND acl.privilege_type = 'EXECUTE'
    ) THEN
      RAISE EXCEPTION 'PUBLIC can execute an application helper function';
    END IF;
    IF EXISTS (
      SELECT 1
      FROM pg_proc p
      CROSS JOIN LATERAL aclexplode(
        COALESCE(p.proacl, acldefault('f', p.proowner))
      ) acl
      WHERE p.oid = function_oid
        AND acl.grantee <> p.proowner
        AND (
          acl.grantee <> runtime_oid
          OR acl.is_grantable
        )
    ) THEN
      RAISE EXCEPTION 'Application-function ACL is outside the owner/runtime allowlist';
    END IF;
    FOREACH role_name IN ARRAY function_roles LOOP
      IF has_function_privilege(role_name, function_oid, 'EXECUTE') THEN
        RAISE EXCEPTION 'A restricted role can execute an application helper function';
      END IF;
    END LOOP;
  END LOOP;

  SELECT count(*) INTO app_function_count
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.prokind IN ('f', 'p', 'w');
  IF app_function_count <> 17 THEN
    RAISE EXCEPTION 'Unexpected number of public application functions';
  END IF;
END;
$final_role_privilege_check$;
```

PostgreSQL 16's `public` schema may grant `USAGE` to `PUBLIC`; this verifier allows that, but rejects `PUBLIC CREATE` and checks effective `CREATE` per role. At the final checkpoint, the 14 application tables, Prisma's `_prisma_migrations` tracking table, and 17 helper/trigger functions must be owned by `proofpilot_migrator`; the tracking table has no non-owner ACL grants. The 13 workspace tables must have RLS enabled, while `UploadSlot` is intentionally exempt because it has no direct role table grants and is accessed only through its reviewed `SECURITY DEFINER` functions. The `public` schema may be owned by `pg_database_owner` (PostgreSQL 15+) or the migrator. The current UUID-based schema has no sequences: the verifier checks any sequence's owner and ACL, then fails closed if one exists. Temporary probe membership must be removed before running the verifier.

## 5. Temporary Prisma config and staged migration support

The temporary config must remain outside the repository and must not import `dotenv/config`. It must reject every host except `127.0.0.1`, every port except the owner-selected port, every database except the exact run-specific name, every user except `proofpilot_migrator`, and every migration set except `full` or `legacy-prefix`.

It must read the migration password only from `PROOFPILOT_IT_MIGRATOR_PASSWORD`, not from repository URL variables or `.env` files. It may construct the URL only for the Prisma datasource field; it must never print or log it.

The PowerShell gate below verifies the existing `proofpilot-it` parent ACL before creating the run directory and never repairs that parent. The config independently requires the expected per-user TEMP path, checks canonical paths and symbolic links, and confines the run root to the exact run-ID child. The PowerShell gate is authoritative for all Windows `ReparsePoint` attributes and ACLs; do not invoke the config unless that gate has passed.

Before invoking Prisma, the owner must stage the reviewed migration files under the exact run directory: `full-migrations` contains all 13 migration directories and `migration_lock.toml`; `legacy-migrations` contains exactly the first nine directories and the same lock file. The temporary config must never point directly to the mutable repository migration directory. Create `migration-manifest.json` in that run directory with the complete ordered list below, a SHA-256 for every listed `migration.sql`, a SHA-256 for `migration_lock.toml`, a reviewed source identifier, and `ownerApproved: true` only after independently reviewing the local source and hashes. Compute the hashes from the reviewed local files (for example, with read-only `Get-FileHash -Algorithm SHA256`), compare the staged copies against those same source files, and approve only matching results. Do not invent or prefill hashes. The placeholders below are deliberately invalid: setup must remain blocked until the owner computes, verifies, and approves every hash. The same full manifest is required in both modes; legacy mode verifies the exact first-nine prefix hashes and files before Prisma receives the staged prefix path. Any missing, extra, reordered, malformed, symlinked, or hash-mismatched file aborts before migration. Hash validation occurs when Prisma loads this config; the owner must keep the staged files unchanged until deployment exits. Keep this manifest free of secrets.

```json
{
  "version": 1,
  "sourceId": "__OWNER_REVIEWED_SOURCE_IDENTIFIER__",
  "ownerApproved": false,
  "migrationLockSha256": "__OWNER_COMPUTED_AND_APPROVED_SHA256__",
  "migrations": [
    { "directory": "20261213000000_initial", "migrationSqlSha256": "__OWNER_COMPUTED_AND_APPROVED_SHA256__" },
    { "directory": "20261213010000_task_archive", "migrationSqlSha256": "__OWNER_COMPUTED_AND_APPROVED_SHA256__" },
    { "directory": "20261213020000_lock_down_public_tables", "migrationSqlSha256": "__OWNER_COMPUTED_AND_APPROVED_SHA256__" },
    { "directory": "20261213030000_workspace_scoped_runtime", "migrationSqlSha256": "__OWNER_COMPUTED_AND_APPROVED_SHA256__" },
    { "directory": "20261213040000_verification_attempts", "migrationSqlSha256": "__OWNER_COMPUTED_AND_APPROVED_SHA256__" },
    { "directory": "20261213050000_review_idempotency", "migrationSqlSha256": "__OWNER_COMPUTED_AND_APPROVED_SHA256__" },
    { "directory": "20261216000000_m4_integrity_slots_reconciliation", "migrationSqlSha256": "__OWNER_COMPUTED_AND_APPROVED_SHA256__" },
    { "directory": "20261216010000_m4_slot_and_reconciliation_hardening", "migrationSqlSha256": "__OWNER_COMPUTED_AND_APPROVED_SHA256__" },
    { "directory": "20261216020000_evidence_insert_guard", "migrationSqlSha256": "__OWNER_COMPUTED_AND_APPROVED_SHA256__" },
    { "directory": "20261216030000_verification_idempotency", "migrationSqlSha256": "__OWNER_COMPUTED_AND_APPROVED_SHA256__" },
    { "directory": "20261217000000_evidence_upload_leases", "migrationSqlSha256": "__OWNER_COMPUTED_AND_APPROVED_SHA256__" },
    { "directory": "20261217010000_verification_run_execution_leases", "migrationSqlSha256": "__OWNER_COMPUTED_AND_APPROVED_SHA256__" },
    { "directory": "20261217020000_verification_rate_limit_index", "migrationSqlSha256": "__OWNER_COMPUTED_AND_APPROVED_SHA256__" }
  ]
}
```

```ts
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import {
  existsSync,
  lstatSync,
  realpathSync,
  readdirSync,
  readFileSync,
  statSync,
} from "node:fs";
import { isAbsolute, join, parse, relative, resolve, sep } from "node:path";

const repositoryRoot = String.raw`C:\Users\DEVENDRA\OneDrive\Desktop\proofpilot-ai`;
const runId = "__OWNER_GENERATED_32_LOWERCASE_HEX_ID__";
const selectedPort = Number("__OWNER_SELECTED_PORT__");
const configuredRunRoot = String.raw`__OWNER_SELECTED_ABSOLUTE_TEMP_RUN_ROOT__`;

const expectedMigrations = [
  "20261213000000_initial",
  "20261213010000_task_archive",
  "20261213020000_lock_down_public_tables",
  "20261213030000_workspace_scoped_runtime",
  "20261213040000_verification_attempts",
  "20261213050000_review_idempotency",
  "20261216000000_m4_integrity_slots_reconciliation",
  "20261216010000_m4_slot_and_reconciliation_hardening",
  "20261216020000_evidence_insert_guard",
  "20261216030000_verification_idempotency",
  "20261217000000_evidence_upload_leases",
  "20261217010000_verification_run_execution_leases",
  "20261217020000_verification_rate_limit_index",
];
const legacyMigrationCount = 9;

function fail(message: string): never {
  throw new Error(message);
}

function samePath(left: string, right: string): boolean {
  return process.platform === "win32"
    ? left.toLowerCase() === right.toLowerCase()
    : left === right;
}

function assertNoSymlinkInPath(path: string): void {
  const absolutePath = resolve(path);
  const pathRoot = parse(absolutePath).root;
  let currentPath = pathRoot;
  for (const segment of relative(pathRoot, absolutePath).split(sep).filter(Boolean)) {
    currentPath = join(currentPath, segment);
    if (lstatSync(currentPath).isSymbolicLink()) {
      fail("Unexpected reparse point in isolated TEMP path.");
    }
  }
}

if (!/^[0-9a-f]{32}$/.test(runId)) {
  fail("Invalid isolated run ID.");
}
if (!Number.isInteger(selectedPort) || selectedPort < 1 ||
    selectedPort > 65535 || selectedPort === 5432) {
  fail("Invalid isolated test port.");
}
const tempEnvironment = process.env["TEMP"];
const localAppData = process.env["LOCALAPPDATA"];
if (!tempEnvironment || !isAbsolute(tempEnvironment) || !existsSync(tempEnvironment) ||
    !localAppData || !isAbsolute(localAppData)) {
  fail("The Windows TEMP directory must exist.");
}
const expectedTempEnvironment = resolve(localAppData, "Temp");
if (!existsSync(expectedTempEnvironment) ||
    !samePath(resolve(tempEnvironment), expectedTempEnvironment)) {
  fail("TEMP does not resolve to the expected per-user directory.");
}
assertNoSymlinkInPath(tempEnvironment);
assertNoSymlinkInPath(expectedTempEnvironment);
const tempRoot = realpathSync(tempEnvironment);
if (!samePath(tempRoot, resolve(tempEnvironment))) {
  fail("TEMP resolves through an unexpected reparse point.");
}
if (!statSync(tempRoot).isDirectory()) {
  fail("The Windows TEMP path is not a directory.");
}
const dedicatedBase = resolve(tempRoot, "proofpilot-it");
if (!existsSync(dedicatedBase) || !statSync(dedicatedBase).isDirectory()) {
  fail("The pre-verified dedicated run parent must already exist.");
}
assertNoSymlinkInPath(dedicatedBase);
const expectedRunRoot = resolve(dedicatedBase, runId);
const resolvedRunRoot = resolve(configuredRunRoot);
const relativeToTemp = relative(tempRoot, resolvedRunRoot);
if (
  !isAbsolute(configuredRunRoot) ||
  samePath(resolvedRunRoot, tempRoot) ||
  !samePath(resolvedRunRoot, expectedRunRoot) ||
  relativeToTemp === ".." ||
  relativeToTemp.startsWith(`..${sep}`)
) {
  fail("The run directory must be the exact dedicated TEMP child for this run ID.");
}
if (!existsSync(resolvedRunRoot) || !statSync(resolvedRunRoot).isDirectory()) {
  fail("The dedicated run directory must already exist.");
}
assertNoSymlinkInPath(resolvedRunRoot);
if (!samePath(realpathSync(resolvedRunRoot), resolvedRunRoot)) {
  fail("The run directory must not resolve through a symlink.");
}

const databaseName = `proofpilot_it_${runId}`;
const migrationSet = process.env["PROOFPILOT_IT_MIGRATION_SET"];
if (migrationSet !== "full" && migrationSet !== "legacy-prefix") {
  fail("Invalid migration set.");
}
const suppliedDatabase = process.env["PROOFPILOT_IT_DATABASE"];
const suppliedPort = Number(process.env["PROOFPILOT_IT_SELECTED_PORT"]);
if (
  suppliedDatabase !== databaseName ||
  !Number.isInteger(suppliedPort) ||
  suppliedPort !== selectedPort
) {
  fail("The selected isolated database or port does not match the run configuration.");
}

for (const variable of [
  "DATABASE_URL",
  "DIRECT_URL",
  "SHADOW_DATABASE_URL",
  "PRISMA_DATABASE_URL",
  "POSTGRES_URL",
  "POSTGRES_PRISMA_URL",
  "POSTGRES_URL_NON_POOLING",
  "SUPABASE_DB_URL",
  "PROOFPILOT_LOCAL_MIGRATION_URL",
  "PROOFPILOT_IT_DATABASE_URL",
  "PROOFPILOT_IT_BOOTSTRAP_PASSWORD",
  "PROOFPILOT_IT_RUNTIME_PASSWORD",
  "POSTGRES_PASSWORD",
  "POSTGRES_PASSWORD_FILE",
  "POSTGRES_USER",
  "POSTGRES_DB",
  "PGHOST",
  "PGHOSTADDR",
  "PGPORT",
  "PGDATABASE",
  "PGUSER",
  "PGPASSWORD",
  "PGPASSFILE",
  "PGSERVICE",
  "PGSERVICEFILE",
  "PGSSLMODE",
  "PGOPTIONS",
  "PGCHANNELBINDING",
  "PGTARGETSESSIONATTRS",
]) {
  if (process.env[variable] !== undefined) {
    fail("Unexpected database connection override is set.");
  }
}

const selectedMigrations = migrationSet === "full"
  ? expectedMigrations
  : expectedMigrations.slice(0, legacyMigrationCount);
const migrationPath = join(
  resolvedRunRoot,
  migrationSet === "full" ? "full-migrations" : "legacy-migrations"
);
const resolvedMigrationPath = resolve(migrationPath);
const relativeMigrationPath = relative(resolvedRunRoot, resolvedMigrationPath);
if (
  relativeMigrationPath === "" ||
  relativeMigrationPath === ".." ||
  relativeMigrationPath.startsWith(`..${sep}`)
) {
  fail("Staged migrations must be a non-symlink child of the run directory.");
}
assertNoSymlinkInPath(resolvedMigrationPath);
if (!existsSync(resolvedMigrationPath) ||
    !statSync(resolvedMigrationPath).isDirectory() ||
    !samePath(realpathSync(resolvedMigrationPath), resolvedMigrationPath)) {
  fail("Staged migration directory is incomplete.");
}

const manifestPath = join(resolvedRunRoot, "migration-manifest.json");
assertNoSymlinkInPath(manifestPath);
if (!existsSync(manifestPath) || !statSync(manifestPath).isFile() ||
    !samePath(realpathSync(manifestPath), manifestPath)) {
  fail("Approved migration manifest is missing.");
}
let parsedManifest: unknown;
try {
  parsedManifest = JSON.parse(readFileSync(manifestPath, "utf8")) as unknown;
} catch {
  fail("Migration manifest is malformed.");
}
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
if (!isRecord(parsedManifest)) {
  fail("Migration manifest is not an object.");
}
const manifestSourceId = parsedManifest["sourceId"];
const expectedMigrationLockHash = parsedManifest["migrationLockSha256"];
const migrationManifestEntries = parsedManifest["migrations"];
if (parsedManifest["version"] !== 1 ||
    parsedManifest["ownerApproved"] !== true ||
    typeof manifestSourceId !== "string" ||
    !/^[A-Za-z0-9._-]{1,128}$/.test(manifestSourceId) ||
    manifestSourceId.startsWith("__OWNER_") ||
    typeof expectedMigrationLockHash !== "string" ||
    !/^[0-9a-f]{64}$/.test(expectedMigrationLockHash) ||
    !Array.isArray(migrationManifestEntries)) {
  fail("Migration manifest is not owner-approved or has invalid fields.");
}
const manifestMigrations = migrationManifestEntries.map((entry: unknown) => {
  if (!isRecord(entry) ||
      typeof entry["directory"] !== "string" ||
      typeof entry["migrationSqlSha256"] !== "string" ||
      !/^[0-9a-f]{64}$/.test(entry["migrationSqlSha256"])) {
    fail("Migration manifest contains an invalid entry.");
  }
  return {
    directory: entry["directory"],
    migrationSqlSha256: entry["migrationSqlSha256"],
  };
});
if (manifestMigrations.length !== expectedMigrations.length ||
    manifestMigrations.some((entry: { directory: string }, index: number) =>
      entry.directory !== expectedMigrations[index]
    )) {
  fail("Migration manifest directory order does not match the reviewed sequence.");
}
const migrationLockPath = join(resolvedMigrationPath, "migration_lock.toml");
const migrationEntries = readdirSync(resolvedMigrationPath, { withFileTypes: true });
if (migrationEntries.some((entry) => entry.isSymbolicLink())) {
  fail("Staged migration contents must not use symbolic links.");
}
const actualMigrationDirectories = migrationEntries
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .sort();
if (
  actualMigrationDirectories.length !== selectedMigrations.length ||
  actualMigrationDirectories.some((name, index) => name !== selectedMigrations[index]) ||
  migrationEntries.length !== selectedMigrations.length + 1 ||
  migrationEntries.some((entry) =>
    !entry.isDirectory() && entry.name !== "migration_lock.toml"
  )
) {
  fail("Staged migration directory names or order do not match the selected manifest.");
}
if (!existsSync(migrationLockPath) ||
    !statSync(migrationLockPath).isFile() ||
    !samePath(realpathSync(migrationLockPath), migrationLockPath)) {
  fail("Staged migration lock file is missing or resolves outside its directory.");
}
const migrationLockHash = createHash("sha256")
  .update(readFileSync(migrationLockPath))
  .digest("hex");
if (migrationLockHash !== expectedMigrationLockHash) {
  fail("Staged migration lock hash does not match the approved manifest.");
}
for (const migrationName of selectedMigrations) {
  const migrationDirectory = join(resolvedMigrationPath, migrationName);
  const migrationFile = join(migrationDirectory, "migration.sql");
  assertNoSymlinkInPath(migrationDirectory);
  assertNoSymlinkInPath(migrationFile);
  const directoryEntries = readdirSync(migrationDirectory, { withFileTypes: true });
  if (directoryEntries.length !== 1 ||
      directoryEntries[0].name !== "migration.sql" ||
      directoryEntries[0].isSymbolicLink() ||
      !directoryEntries[0].isFile() ||
      !existsSync(migrationFile) ||
      !statSync(migrationFile).isFile() ||
      !samePath(realpathSync(migrationFile), migrationFile)) {
    fail("Staged migration directory must contain only its regular migration.sql file.");
  }
  const expectedEntry = manifestMigrations.find(
    (entry: { directory: string }) => entry.directory === migrationName
  );
  const actualHash = createHash("sha256")
    .update(readFileSync(migrationFile))
    .digest("hex");
  if (!expectedEntry || actualHash !== expectedEntry.migrationSqlSha256) {
    fail("Staged migration SQL hash does not match the approved manifest.");
  }
}

const password = process.env["PROOFPILOT_IT_MIGRATOR_PASSWORD"];
if (!password) {
  fail("Missing isolated migration password.");
}

const datasourceUrl = new URL("postgresql://127.0.0.1");
datasourceUrl.hostname = "127.0.0.1";
datasourceUrl.port = String(selectedPort);
datasourceUrl.username = "proofpilot_migrator";
datasourceUrl.password = password;
datasourceUrl.pathname = `/${databaseName}`;

const require = createRequire(join(repositoryRoot, "package.json"));
const { defineConfig } = require("prisma/config") as {
  defineConfig: (input: object) => object;
};

export default defineConfig({
  schema: join(repositoryRoot, "prisma", "schema.prisma"),
  migrations: { path: migrationPath },
  datasource: { url: datasourceUrl.toString() },
});
```

The config must not log `datasourceUrl`, `datasourceUrl.toString()`, or raw errors containing it. The URL is constructed only from the fixed host, selected port, generated database name, fixed migration user, and protected password variable. Never import dotenv or load repository environment files.

## 6. Complete host identity verification script

This proposed script is meant to run outside the repository after setup approval. Before Docker inspection or database connection, it checks that the active context name and endpoint exactly match the same owner-approved local Docker Desktop values used by the setup and cleanup scripts, and rejects `DOCKER_HOST` or `DOCKER_CONTEXT` overrides. It reads the database password only from `PROOFPILOT_IT_MIGRATOR_PASSWORD` and writes no URL or password.

```js
"use strict";

const { createRequire } = require("node:module");
const { isIP } = require("node:net");
const { execFileSync } = require("node:child_process");
const repositoryRequire = createRequire(
  String.raw`C:\Users\DEVENDRA\OneDrive\Desktop\proofpilot-ai\package.json`
);
const { Client } = repositoryRequire("pg");

// This is the host-side published endpoint, not PostgreSQL's container address.
const selectedHost = "127.0.0.1";
const approvedDockerContextName = "desktop-linux";
const approvedDockerEndpoint = "npipe:////./pipe/dockerDesktopLinuxEngine";
const approvedPublishedPort = Number("__OWNER_APPROVED_PUBLISHED_PORT__");
const suppliedPublishedPort = Number(process.env.PROOFPILOT_IT_SELECTED_PORT);
const expectedContainerPort = 5432;
const expectedDatabase = process.env.PROOFPILOT_IT_DATABASE;
const expectedUser = "proofpilot_migrator";
const password = process.env.PROOFPILOT_IT_MIGRATOR_PASSWORD;
const unexpectedConnectionVariables = [
  "DATABASE_URL",
  "DIRECT_URL",
  "SHADOW_DATABASE_URL",
  "PRISMA_DATABASE_URL",
  "POSTGRES_URL",
  "POSTGRES_PRISMA_URL",
  "POSTGRES_URL_NON_POOLING",
  "SUPABASE_DB_URL",
  "PROOFPILOT_LOCAL_MIGRATION_URL",
  "PROOFPILOT_IT_DATABASE_URL",
  "PROOFPILOT_IT_BOOTSTRAP_PASSWORD",
  "PROOFPILOT_IT_RUNTIME_PASSWORD",
  "PGHOST",
  "PGHOSTADDR",
  "PGPORT",
  "PGDATABASE",
  "PGUSER",
  "PGPASSWORD",
  "PGPASSFILE",
  "PGSERVICE",
  "PGSERVICEFILE",
  "PGSSLMODE",
  "PGOPTIONS",
  "PGCHANNELBINDING",
  "PGTARGETSESSIONATTRS",
];

function fail(message) {
  console.error(`Target verification failed: ${message}`);
  process.exitCode = 1;
}

function verifyApprovedDockerContext() {
  if (approvedDockerContextName.startsWith("__OWNER_") ||
      approvedDockerEndpoint.startsWith("__OWNER_") ||
      process.env.DOCKER_HOST !== undefined ||
      process.env.DOCKER_CONTEXT !== undefined ||
      /^(tcp|ssh):\/\//i.test(approvedDockerEndpoint) ||
      !/^(npipe|unix):\/\//i.test(approvedDockerEndpoint)) {
    throw new Error("Docker context approval is incomplete");
  }
  const activeContext = execFileSync("docker", ["context", "show"], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
    timeout: 5000,
  }).trim();
  if (activeContext !== approvedDockerContextName) {
    throw new Error("Docker context mismatch");
  }
  const activeEndpoint = execFileSync(
    "docker",
    ["context", "inspect", activeContext, "--format", "{{.Endpoints.docker.Host}}"],
    {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 5000,
    }
  ).trim();
  if (activeEndpoint !== approvedDockerEndpoint) {
    throw new Error("Docker endpoint mismatch");
  }
}

async function main() {
  let client;
  try {
    if (unexpectedConnectionVariables.some((name) => process.env[name] !== undefined)) {
      fail("unexpected connection override is set");
      return;
    }
    if (selectedHost !== "127.0.0.1") {
      fail("invalid host endpoint");
      return;
    }
    if (!Number.isInteger(approvedPublishedPort) ||
        approvedPublishedPort < 1 ||
        approvedPublishedPort > 65535 ||
        approvedPublishedPort === expectedContainerPort ||
        suppliedPublishedPort !== approvedPublishedPort) {
      fail("invalid selected port");
      return;
    }
    if (!Number.isInteger(expectedContainerPort) || expectedContainerPort !== 5432) {
      fail("invalid PostgreSQL container port");
      return;
    }
    if (!/^proofpilot_it_[0-9a-f]{32}$/.test(expectedDatabase ?? "")) {
      fail("invalid target database name");
      return;
    }
    if (!password) {
      fail("missing protected migration password");
      return;
    }

    const runId = expectedDatabase.slice("proofpilot_it_".length);
    const expectedContainer = `proofpilot-it-pg16-${runId}`;
    let publishedMappings;
    try {
      verifyApprovedDockerContext();
      publishedMappings = execFileSync(
        "docker",
        ["--context", approvedDockerContextName, "container", "port", expectedContainer, `${expectedContainerPort}/tcp`],
        {
          encoding: "utf8",
          stdio: ["ignore", "pipe", "ignore"],
          timeout: 5000,
        }
      ).trim().split(/\r?\n/);
    } catch {
      fail("published endpoint verification failed");
      return;
    }
    if (publishedMappings.length !== 1 ||
        publishedMappings[0] !== `${selectedHost}:${approvedPublishedPort}`) {
      fail("unexpected Docker published-port mapping");
      return;
    }

    client = new Client({
      host: selectedHost,
      port: approvedPublishedPort,
      database: expectedDatabase,
      user: expectedUser,
      password,
      ssl: false,
      connectionTimeoutMillis: 5000,
    });

    await client.connect();
    const result = await client.query(
      "SELECT current_database() AS database_name, " +
      "current_user AS role_name, " +
      "inet_server_port() AS container_server_port, " +
      "host(inet_server_addr()) AS server_address"
    );

    if (result.rows.length !== 1) {
      fail("unexpected identity result");
      return;
    }

    const row = result.rows[0];
    if (row.database_name !== expectedDatabase) {
      fail("unexpected database");
      return;
    }
    if (row.role_name !== expectedUser) {
      fail("unexpected database role");
      return;
    }
    if (Number(row.container_server_port) !== expectedContainerPort) {
      fail("unexpected PostgreSQL container port");
      return;
    }
    if (typeof row.server_address !== "string" || isIP(row.server_address) === 0) {
      fail("invalid PostgreSQL server address");
      return;
    }

    console.log("Disposable migration target identity verified.");
  } catch {
    fail("connection or identity verification failed");
  } finally {
    if (client) {
      try {
        await client.end();
      } catch {
        fail("connection cleanup failed");
      }
    }
  }
}

void main();
```

The `pg` client configuration establishes the **host-side endpoint** as `127.0.0.1:<approved-published-port>`. Before connecting, the script separately asks Docker for the exact container's `5432/tcp` published mapping and requires the one result `127.0.0.1:<approved-published-port>`; it does not infer that mapping from PostgreSQL. PostgreSQL returns `current_database()`, `current_user`, `inet_server_port()`, and `inet_server_addr()`. The database and role must match the generated database and `proofpilot_migrator`; the internal listener port must be `5432`. The server address may be the container's internal interface address, so it is checked only for valid IP syntax and not required to equal `127.0.0.1`. Docker labels and network attachment are verified separately during setup.

Docker Desktop's ability to pass host traffic to a loopback-published port on an internal network is an assumption. If the identity check cannot reach this exact endpoint, stop; do not switch to `0.0.0.0`, attach to a non-internal network, or use another database service.

After explicit approval, replace the port placeholder with the exact owner-approved published host port, securely set `PROOFPILOT_IT_MIGRATOR_PASSWORD`, `PROOFPILOT_IT_DATABASE`, and `PROOFPILOT_IT_SELECTED_PORT` to that same approved port, run the script, and clear all three variables in `finally`. Never pass the password as an argument. Errors remain generic and contain no connection string.

## 7. Proposed PowerShell lifecycle

These commands are proposals only. The host-side published port is `55432` in this example; PostgreSQL listens on container port `5432`. The ports are intentionally different. Set the context name and endpoint placeholders to the same exact owner-approved local Docker Desktop values established in section 2; never approve values merely because the context name looks local. Recheck the selected host port immediately before container creation.

```powershell
$ErrorActionPreference = "Stop"
$repositoryRoot = "C:\Users\DEVENDRA\OneDrive\Desktop\proofpilot-ai"
$approvedDockerContextName = "desktop-linux"
$approvedDockerEndpoint = "npipe:////./pipe/dockerDesktopLinuxEngine"
$tempValue = $env:TEMP
function Assert-ApprovedLocalDockerContext {
    if ($env:DOCKER_HOST -ne $null -or $env:DOCKER_CONTEXT -ne $null) {
        throw "Docker endpoint environment overrides are not allowed."
    }
    if ($approvedDockerContextName -like "__OWNER_*__" -or
        $approvedDockerEndpoint -like "__OWNER_*__" -or
        $approvedDockerEndpoint -match '(?i)^(tcp|ssh)://') {
        throw "An owner-approved local Docker Desktop context and endpoint are required."
    }

    $activeContext = docker context show
    if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace($activeContext)) {
        throw "Could not verify the active Docker context."
    }
    $activeContext = $activeContext.Trim()
    if ($activeContext -cne $approvedDockerContextName) {
        throw "The active Docker context does not match the owner-approved context."
    }

    $activeEndpoint = docker context inspect $activeContext --format '{{.Endpoints.docker.Host}}'
    if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace($activeEndpoint)) {
        throw "Could not verify the Docker endpoint."
    }
    $activeEndpoint = $activeEndpoint.Trim()
    if ($activeEndpoint -notmatch '(?i)^(npipe|unix)://' -or
        $activeEndpoint -cne $approvedDockerEndpoint) {
        throw "The Docker endpoint is not the exact owner-approved local endpoint."
    }
}
function Get-ExactDockerMatches {
    param(
        [Parameter(Mandatory = $true)]
        [ValidateSet("container", "network")]
        [string]$Kind,
        [Parameter(Mandatory = $true)]
        [string]$ExpectedName
    )

    Assert-ApprovedLocalDockerContext
    if ($Kind -eq "container") {
        $candidateNames = docker --context $approvedDockerContextName container ls -a --format "{{.Names}}"
    }
    else {
        $candidateNames = docker --context $approvedDockerContextName network ls --format "{{.Name}}"
    }
    if ($LASTEXITCODE -ne 0) {
        throw "Docker resource enumeration failed."
    }
    $exactMatches = @(
        $candidateNames |
            ForEach-Object { ([string]$_).Trim().TrimStart("/") } |
            Where-Object { $_ -ceq $ExpectedName }
    )
    return $exactMatches
}
Assert-ApprovedLocalDockerContext

function Assert-NoReparsePointsInPath([string]$Path) {
    $cursor = [IO.DirectoryInfo]::new([IO.Path]::GetFullPath($Path))
    while ($null -ne $cursor) {
        $item = Get-Item -LiteralPath $cursor.FullName -Force -ErrorAction Stop
        if (($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) {
            throw "Unexpected reparse point in an approved path."
        }
        if ([string]::Equals(
            $cursor.FullName,
            $cursor.Root.FullName,
            [StringComparison]::OrdinalIgnoreCase
        )) {
            break
        }
        $cursor = $cursor.Parent
    }
}
function Get-OptionalLiteralItem([string]$Path) {
    try {
        Get-Item -LiteralPath $Path -Force -ErrorAction Stop
    }
    catch [System.Management.Automation.ItemNotFoundException] {
        return $null
    }
}
function Assert-CurrentUserOnlyDirectoryAcl(
    [string]$Path,
    [string]$CurrentSid,
    [string]$Purpose
) {
    $acl = Get-Acl -LiteralPath $Path
    $ownerSid = $acl.GetOwner([Security.Principal.SecurityIdentifier]).Value
    $expectedInheritance = [Security.AccessControl.InheritanceFlags]::ContainerInherit -bor
        [Security.AccessControl.InheritanceFlags]::ObjectInherit
    if ($acl.Access.Count -ne 1 -or $ownerSid -ne $CurrentSid) {
        throw "$Purpose ACL has an unexpected owner or identity."
    }
    $rule = $acl.Access[0]
    $ruleSid = $rule.IdentityReference.Translate(
        [Security.Principal.SecurityIdentifier]
    ).Value
    if ($ruleSid -ne $CurrentSid -or
        $rule.AccessControlType -ne [Security.AccessControl.AccessControlType]::Allow -or
        $rule.IsInherited -or
        $rule.FileSystemRights -ne [Security.AccessControl.FileSystemRights]::FullControl -or
        $rule.InheritanceFlags -ne $expectedInheritance -or
        $rule.PropagationFlags -ne [Security.AccessControl.PropagationFlags]::None) {
        throw "$Purpose ACL has unexpected permissions."
    }
}
function Assert-CurrentUserOnlySecretFileAcl(
    [string]$Path,
    [string]$CurrentSid
) {
    $acl = Get-Acl -LiteralPath $Path
    $ownerSid = $acl.GetOwner([Security.Principal.SecurityIdentifier]).Value
    $ruleSid = $null
    if ($acl.Access.Count -eq 1) {
        $ruleSid = $acl.Access[0].IdentityReference.Translate(
            [Security.Principal.SecurityIdentifier]
        ).Value
    }
    $readRights = [int][Security.AccessControl.FileSystemRights]::Read
    $synchronizeRights = [int][Security.AccessControl.FileSystemRights]::Synchronize
    $allowedSecretRights = $readRights -bor $synchronizeRights
    $actualSecretRights = 0
    if ($acl.Access.Count -eq 1) {
        $actualSecretRights = [int]$acl.Access[0].FileSystemRights
    }
    $hasRequiredReadRights =
        ($actualSecretRights -band $readRights) -eq $readRights
    $hasOnlyAllowedRights =
        ($actualSecretRights -band $allowedSecretRights) -eq $actualSecretRights
    if ($acl.Access.Count -ne 1 -or $ownerSid -ne $CurrentSid -or
        $ruleSid -ne $CurrentSid -or
        $acl.Access[0].AccessControlType -ne
            [Security.AccessControl.AccessControlType]::Allow -or
        $acl.Access[0].IsInherited -or
        -not $hasRequiredReadRights -or -not $hasOnlyAllowedRights -or
        $acl.Access[0].InheritanceFlags -ne
            [Security.AccessControl.InheritanceFlags]::None -or
        $acl.Access[0].PropagationFlags -ne
            [Security.AccessControl.PropagationFlags]::None) {
        throw "Bootstrap secret ACL verification failed."
    }
}

$localAppData = [Environment]::GetFolderPath(
    [Environment+SpecialFolder]::LocalApplicationData
)
$expectedTempRoot = Join-Path $localAppData "Temp"
if (-not $tempValue -or -not [IO.Path]::IsPathRooted($tempValue) -or
    -not (Test-Path -LiteralPath $tempValue -PathType Container) -or
    -not (Test-Path -LiteralPath $expectedTempRoot -PathType Container)) {
    throw "Expected per-user TEMP directory is unavailable."
}
Assert-NoReparsePointsInPath $tempValue
Assert-NoReparsePointsInPath $expectedTempRoot
$tempRoot = (Resolve-Path -LiteralPath $tempValue).Path
$resolvedExpectedTempRoot = (Resolve-Path -LiteralPath $expectedTempRoot).Path
if (-not [string]::Equals(
    $tempRoot,
    $resolvedExpectedTempRoot,
    [StringComparison]::OrdinalIgnoreCase
)) {
    throw "%TEMP% does not resolve to the expected per-user Temp directory."
}
Assert-NoReparsePointsInPath $tempRoot

$runId = [guid]::NewGuid().ToString("N").ToLowerInvariant()
if ($runId -notmatch '^[0-9a-f]{32}$') {
    throw "Run ID is invalid."
}
$container = "proofpilot-it-pg16-$runId"
$network = "proofpilot-it-net-$runId"
$database = "proofpilot_it_$runId"
$hostPort = 55432
$containerPort = 5432
if ($hostPort -lt 1 -or $hostPort -gt 65535 -or $hostPort -eq $containerPort) {
    throw "Published host port must be a valid TCP port distinct from container port 5432."
}
$runParent = Join-Path $tempRoot "proofpilot-it"
$runRoot = Join-Path $runParent $runId
$bootstrapPasswordFile = Join-Path $runRoot "bootstrap-password"
$manifestPath = Join-Path $runRoot "run-manifest.json"
$immutableImageId = "__OWNER_VERIFIED_LOCAL_SHA256_IMAGE_ID__"
$currentSid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value

if (-not (Test-Path -LiteralPath $runParent -PathType Container)) {
    throw "The pre-existing dedicated run parent is required."
}
Assert-NoReparsePointsInPath $runParent
$resolvedRunParent = (Resolve-Path -LiteralPath $runParent).Path
$expectedRunParent = Join-Path $tempRoot "proofpilot-it"
if (-not [string]::Equals(
    $resolvedRunParent,
    $expectedRunParent,
    [StringComparison]::OrdinalIgnoreCase
)) {
    throw "Dedicated run parent resolves outside the expected TEMP child."
}
Assert-NoReparsePointsInPath $resolvedRunParent
Assert-CurrentUserOnlyDirectoryAcl $resolvedRunParent $currentSid "Run-parent"

$temporaryConnectionVariables = @(
    "DATABASE_URL", "DIRECT_URL", "SHADOW_DATABASE_URL", "PRISMA_DATABASE_URL",
    "POSTGRES_URL", "POSTGRES_PRISMA_URL", "POSTGRES_URL_NON_POOLING", "SUPABASE_DB_URL",
    "PROOFPILOT_LOCAL_MIGRATION_URL", "PROOFPILOT_IT_DATABASE_URL",
    "PROOFPILOT_IT_BOOTSTRAP_PASSWORD", "PROOFPILOT_IT_MIGRATOR_PASSWORD",
    "PROOFPILOT_IT_RUNTIME_PASSWORD", "PROOFPILOT_IT_DATABASE",
    "PROOFPILOT_IT_SELECTED_PORT", "PROOFPILOT_IT_MIGRATION_SET",
    "POSTGRES_PASSWORD", "POSTGRES_PASSWORD_FILE", "POSTGRES_USER", "POSTGRES_DB",
    "PGHOST", "PGHOSTADDR", "PGPORT", "PGDATABASE", "PGUSER", "PGPASSWORD",
    "PGPASSFILE", "PGSERVICE", "PGSERVICEFILE", "PGSSLMODE", "PGOPTIONS",
    "PGCHANNELBINDING", "PGTARGETSESSIONATTRS"
)
foreach ($name in $temporaryConnectionVariables) {
    if ([Environment]::GetEnvironmentVariable($name, "Process") -ne $null) {
        throw "Unexpected database environment override is set; setup refused."
    }
}

$bootstrapSecure = $null
$migratorSecure = $null
$bootstrapBstr = [IntPtr]::Zero
$migratorBstr = [IntPtr]::Zero
$plainBootstrapPassword = $null
$plainMigratorPassword = $null
$runDirectoryCreated = $false
$originalSetupError = $null
$cleanupFailureCodes = [System.Collections.Generic.List[string]]::new()

try {
    if (Test-Path -LiteralPath $runRoot) {
        throw "Run directory already exists; choose a fresh run ID."
    }
    New-Item -ItemType Directory -Path $runRoot | Out-Null
    $runDirectoryCreated = $true
    $resolvedRunRoot = (Resolve-Path -LiteralPath $runRoot).Path
    if (-not [string]::Equals(
        $resolvedRunRoot,
        $runRoot,
        [StringComparison]::OrdinalIgnoreCase
    )) {
        throw "Run directory is not the exact dedicated TEMP child."
    }
    Assert-NoReparsePointsInPath $resolvedRunRoot

    & icacls.exe $runRoot /inheritance:r /grant:r "*${currentSid}:(OI)(CI)F" | Out-Null
    if ($LASTEXITCODE -ne 0) {
        throw "Could not restrict run-directory ACL."
    }
    Assert-CurrentUserOnlyDirectoryAcl $runRoot $currentSid "Run-directory"

    # Enumerate candidates, then compare exact names locally; never reuse resources.
    $containerCollision = @(Get-ExactDockerMatches -Kind container -ExpectedName $container)
    if ($containerCollision.Count -ne 0) {
        throw "Container-name check failed or the exact name already exists."
    }
    $networkCollision = @(Get-ExactDockerMatches -Kind network -ExpectedName $network)
    if ($networkCollision.Count -ne 0) {
        throw "Network-name check failed or the exact name already exists."
    }

    # Host port 55432 is only an example. This bind check does not reserve it.
    $listener = [System.Net.Sockets.TcpListener]::new(
        [System.Net.IPAddress]::Loopback,
        $hostPort
    )
    try {
        $listener.Start()
    }
    catch {
        throw "Selected loopback host port is unavailable."
    }
    finally {
        $listener.Stop()
    }

    if ($immutableImageId -notmatch '^sha256:[0-9a-f]{64}$') {
        throw "Immutable PostgreSQL image ID is not configured."
    }
    Assert-ApprovedLocalDockerContext
    $confirmedImageId = docker --context $approvedDockerContextName image inspect $immutableImageId --format "{{.Id}}"
    if ($LASTEXITCODE -ne 0 -or $confirmedImageId -ne $immutableImageId) {
        throw "Immutable image ID is unavailable."
    }

    # Manifest has identifiers and immutable image ID only; never put secrets in it.
    @{
        runId = $runId
        container = $container
        network = $network
        database = $database
        dockerContext = $approvedDockerContextName
        dockerEndpoint = $approvedDockerEndpoint
        host = "127.0.0.1"
        hostPort = $hostPort
        containerPort = $containerPort
        imageId = $immutableImageId
    } | ConvertTo-Json | Set-Content -LiteralPath $manifestPath -Encoding UTF8

    $bootstrapSecure = Read-Host "Disposable bootstrap password" -AsSecureString
    $bootstrapBstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($bootstrapSecure)
    try {
        $plainBootstrapPassword = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bootstrapBstr)
        [IO.File]::WriteAllText(
            $bootstrapPasswordFile,
            $plainBootstrapPassword,
            [Text.UTF8Encoding]::new($false)
        )
    }
    finally {
        try {
            [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bootstrapBstr)
            $bootstrapBstr = [IntPtr]::Zero
        }
        catch {
            [void]$cleanupFailureCodes.Add("BOOTSTRAP_MEMORY_CLEANUP_FAILED")
        }
        $plainBootstrapPassword = $null
    }
    try {
        $bootstrapSecure.Dispose()
        $bootstrapSecure = $null
    }
    catch {
        [void]$cleanupFailureCodes.Add("BOOTSTRAP_SECURESTRING_CLEANUP_FAILED")
    }

    & icacls.exe $bootstrapPasswordFile /inheritance:r /grant:r "*${currentSid}:(R)" | Out-Null
    if ($LASTEXITCODE -ne 0) {
        throw "Could not restrict bootstrap-secret ACL."
    }
    Assert-CurrentUserOnlySecretFileAcl $bootstrapPasswordFile $currentSid

    # Create only the run-specific internal network and attach its run label.
    Assert-ApprovedLocalDockerContext
    docker --context $approvedDockerContextName network create --internal --label "proofpilot.it.run=$runId" $network | Out-Null
    if ($LASTEXITCODE -ne 0) {
        throw "Internal network creation failed."
    }
    $createdNetworkMatches = @(Get-ExactDockerMatches -Kind network -ExpectedName $network)
    if ($createdNetworkMatches.Count -ne 1) {
        throw "Created network did not resolve to exactly one exact-name candidate."
    }
    Assert-ApprovedLocalDockerContext
    $networkInfo = docker --context $approvedDockerContextName network inspect --format `
        '{{.Name}}|{{.Internal}}|{{index .Labels "proofpilot.it.run"}}' $network
    if ($LASTEXITCODE -ne 0 -or $networkInfo -ne "$network|true|$runId") {
        throw "Internal network identity verification failed."
    }
    Assert-ApprovedLocalDockerContext
    $networkBeforeStart = docker --context $approvedDockerContextName network inspect --format `
        '{{.Name}}|{{.Internal}}|{{index .Labels "proofpilot.it.run"}}|{{range $id, $attached := .Containers}}{{$attached.Name}};{{end}}' $network
    if ($LASTEXITCODE -ne 0 -or $networkBeforeStart -ne "$network|true|$runId|") {
        throw "Run-specific network is not empty before container creation."
    }

    # Recheck the host port immediately before publishing it.
    $listener = [System.Net.Sockets.TcpListener]::new(
        [System.Net.IPAddress]::Loopback,
        $hostPort
    )
    try {
        $listener.Start()
    }
    catch {
        throw "Selected loopback host port became unavailable."
    }
    finally {
        $listener.Stop()
    }

    # 127.0.0.1:hostPort forwards to containerPort 5432; use the immutable image ID.
    $containerCollision = @(Get-ExactDockerMatches -Kind container -ExpectedName $container)
    if ($containerCollision.Count -ne 0) {
        throw "Exact container name appeared before creation."
    }
    $createdNetworkMatches = @(Get-ExactDockerMatches -Kind network -ExpectedName $network)
    if ($createdNetworkMatches.Count -ne 1) {
        throw "Exact run network is unavailable before container creation."
    }
    Assert-ApprovedLocalDockerContext
    docker --context $approvedDockerContextName run --pull=never --detach --rm `
        --name $container `
        --label "proofpilot.it.run=$runId" `
        --network $network `
        --publish "127.0.0.1:${hostPort}:${containerPort}" `
        --mount "type=bind,source=$bootstrapPasswordFile,target=/run/secrets/bootstrap-password,readonly" `
        --env POSTGRES_USER=proofpilot_bootstrap `
        --env POSTGRES_DB=postgres `
        --env POSTGRES_PASSWORD_FILE=/run/secrets/bootstrap-password `
        $immutableImageId | Out-Null
    if ($LASTEXITCODE -ne 0) {
        throw "Disposable container creation failed."
    }

    $createdContainerMatches = @(Get-ExactDockerMatches -Kind container -ExpectedName $container)
    if ($createdContainerMatches.Count -ne 1) {
        throw "Created container did not resolve to exactly one exact-name candidate."
    }
    Assert-ApprovedLocalDockerContext
    $containerInfo = docker --context $approvedDockerContextName container inspect --format `
        '{{.Name}}|{{index .Config.Labels "proofpilot.it.run"}}|{{range $networkName, $network := .NetworkSettings.Networks}}{{$networkName}};{{end}}' $container
    if ($LASTEXITCODE -ne 0 -or
        $containerInfo -ne "/$container|$runId|$network;") {
        throw "Container label or network attachment verification failed."
    }
    Assert-ApprovedLocalDockerContext
    $networkWithContainer = docker --context $approvedDockerContextName network inspect --format `
        '{{.Name}}|{{.Internal}}|{{index .Labels "proofpilot.it.run"}}|{{range $id, $attached := .Containers}}{{$attached.Name}};{{end}}' $network
    if ($LASTEXITCODE -ne 0 -or
        $networkWithContainer -ne "$network|true|$runId|$container;") {
        throw "Run-specific network membership verification failed."
    }

    # Do not treat pg_isready alone as proof that the image entrypoint finished
    # its temporary initialization-server phase.
    $deadline = (Get-Date).AddSeconds(90)
    $initComplete = $false
    do {
        Assert-ApprovedLocalDockerContext
        $containerLogs = docker --context $approvedDockerContextName logs --tail 200 $container 2>&1
        if ($LASTEXITCODE -ne 0) {
            throw "Could not verify PostgreSQL initialization completion."
        }
        if (($containerLogs -join "`n").Contains(
            "PostgreSQL init process complete; ready for start up."
        )) {
            $initComplete = $true
            break
        }
        Start-Sleep -Seconds 1
    } while ((Get-Date) -lt $deadline)
    $containerLogs = $null
    if (-not $initComplete) {
        throw "PostgreSQL initialization completion was not confirmed."
    }

    # The marker follows initdb and all initialization scripts. Wait for the
    # final server (not the temporary initialization server) before proceeding.
    $deadline = (Get-Date).AddSeconds(90)
    $finalServerReady = $false
    do {
        Assert-ApprovedLocalDockerContext
        docker --context $approvedDockerContextName exec $container pg_isready -U proofpilot_bootstrap -d postgres | Out-Null
        if ($LASTEXITCODE -eq 0) {
            $finalServerReady = $true
            break
        }
        Start-Sleep -Seconds 1
    } while ((Get-Date) -lt $deadline)
    if (-not $finalServerReady) {
        throw "Final disposable PostgreSQL server did not become ready."
    }

    # Initialization has consumed POSTGRES_PASSWORD_FILE and stored the role
    # verifier. The entrypoint does not need the host file after this point.
    # If the host refuses unlink while the read-only bind mount exists, stop;
    # do not force unmounting or change the mount.
    $secretFullPath = [IO.Path]::GetFullPath($bootstrapPasswordFile)
    if ([IO.Path]::GetDirectoryName($secretFullPath) -ne
        [IO.Path]::GetFullPath($runRoot) -or
        [IO.Path]::GetFileName($secretFullPath) -ne "bootstrap-password") {
        throw "Refusing to delete a secret outside this run directory."
    }
    $secretItem = Get-OptionalLiteralItem $secretFullPath
    if ($null -ne $secretItem) {
        if (($secretItem.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) {
            throw "Refusing to delete a reparse-point secret path."
        }
        if ($secretItem.PSIsContainer) {
            throw "Refusing to delete a non-file secret path."
        }
        Assert-CurrentUserOnlySecretFileAcl $secretFullPath $currentSid
        Remove-Item -LiteralPath $secretFullPath -Force -ErrorAction Stop
    }
    if ($null -ne (Get-OptionalLiteralItem $secretFullPath)) {
        throw "Bootstrap secret file remains after initialization."
    }

    # Run the canonical section-3 file; do not keep a second SQL copy here.
    $provisioningSqlPath = Join-Path $runRoot "provisioning.sql"
    if (-not (Test-Path -LiteralPath $provisioningSqlPath -PathType Leaf)) {
        throw "Canonical provisioning.sql is missing from this run directory."
    }
    if (-not [string]::Equals(
        (Resolve-Path -LiteralPath $provisioningSqlPath).Path,
        [IO.Path]::GetFullPath($provisioningSqlPath),
        [StringComparison]::OrdinalIgnoreCase
    )) {
        throw "Canonical provisioning.sql resolves outside this run directory."
    }
    Assert-ApprovedLocalDockerContext
    Get-Content -LiteralPath $provisioningSqlPath -Raw |
        docker --context $approvedDockerContextName exec -i $container psql -X -U proofpilot_bootstrap -d postgres `
            -v ON_ERROR_STOP=1 -v "db_name=$database" | Out-Null
    if ($LASTEXITCODE -ne 0) {
        throw "Disposable role/database provisioning failed."
    }

    # Set the three login-role passwords at the container's local psql prompt.
    # psql \password hides input; the password is not a command argument.
    Assert-ApprovedLocalDockerContext
    docker --context $approvedDockerContextName exec -it $container psql -X -U proofpilot_bootstrap -d postgres
    if ($LASTEXITCODE -ne 0) {
        throw "Interactive role-password setup failed."
    }
    # At psql, enter \password proofpilot_migrator, then runtime and probe.

    # Run the target identity check and Prisma migration only after approval.
    $configPath = Join-Path $runRoot "prisma-it.config.ts"
    $identityScript = Join-Path $runRoot "verify-target.cjs"
    $prismaCli = Join-Path $repositoryRoot "node_modules\.bin\prisma.cmd"
    $env:PROOFPILOT_IT_DATABASE = $database
    $env:PROOFPILOT_IT_SELECTED_PORT = [string]$hostPort
    $env:PROOFPILOT_IT_MIGRATION_SET = "full"
    $migratorSecure = Read-Host "Disposable migration-role password" -AsSecureString
    $migratorBstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($migratorSecure)
    try {
        $plainMigratorPassword = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($migratorBstr)
        $env:PROOFPILOT_IT_MIGRATOR_PASSWORD = $plainMigratorPassword
        & node $identityScript
        if ($LASTEXITCODE -ne 0) {
            throw "Disposable target identity verification failed."
        }
        $migrationOutput = & $prismaCli migrate deploy --config $configPath 2>&1
        $migrationExitCode = $LASTEXITCODE
        $migrationOutput = $null
        if ($migrationExitCode -ne 0) {
            throw "Prisma migration deployment failed."
        }
    }
    finally {
        try {
            Remove-Item Env:\PROOFPILOT_IT_MIGRATOR_PASSWORD -ErrorAction Stop
            if ([Environment]::GetEnvironmentVariable(
                "PROOFPILOT_IT_MIGRATOR_PASSWORD",
                "Process"
            ) -ne $null) {
                throw "Environment value remains."
            }
        }
        catch {
            [void]$cleanupFailureCodes.Add("MIGRATOR_ENV_CLEANUP_FAILED")
        }
        try {
            [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($migratorBstr)
            $migratorBstr = [IntPtr]::Zero
        }
        catch {
            [void]$cleanupFailureCodes.Add("MIGRATOR_MEMORY_CLEANUP_FAILED")
        }
        $plainMigratorPassword = $null
        try {
            if ($migratorSecure) {
                $migratorSecure.Dispose()
                $migratorSecure = $null
            }
        }
        catch {
            [void]$cleanupFailureCodes.Add("MIGRATOR_SECURESTRING_CLEANUP_FAILED")
        }
    }

    # Do not request the runtime password during migration setup. An approved
    # integration-test runner should request it only for its own bounded process.
}
catch {
    $originalSetupError = $_
}
finally {
    foreach ($name in @(
        "POSTGRES_PASSWORD",
        "POSTGRES_PASSWORD_FILE",
        "PROOFPILOT_IT_DATABASE_URL",
        "PROOFPILOT_IT_BOOTSTRAP_PASSWORD",
        "PROOFPILOT_IT_MIGRATOR_PASSWORD",
        "PROOFPILOT_IT_RUNTIME_PASSWORD",
        "PROOFPILOT_IT_DATABASE",
        "PROOFPILOT_IT_SELECTED_PORT",
        "PROOFPILOT_IT_MIGRATION_SET",
        "PROOFPILOT_LOCAL_MIGRATION_URL",
        "DATABASE_URL",
        "DIRECT_URL",
        "SHADOW_DATABASE_URL",
        "PGPASSWORD",
        "PGHOST",
        "PGHOSTADDR",
        "PGPORT",
        "PGDATABASE",
        "PGUSER",
        "PGPASSFILE",
        "PGSERVICE",
        "PGSERVICEFILE",
        "PGSSLMODE",
        "PGOPTIONS",
        "PGCHANNELBINDING",
        "PGTARGETSESSIONATTRS",
        "PRISMA_DATABASE_URL",
        "POSTGRES_URL",
        "POSTGRES_PRISMA_URL",
        "POSTGRES_URL_NON_POOLING",
        "SUPABASE_DB_URL",
        "POSTGRES_USER",
        "POSTGRES_DB"
    )) {
        try {
            if ([Environment]::GetEnvironmentVariable($name, "Process") -ne $null) {
                Remove-Item "Env:\$name" -ErrorAction Stop
            }
            if ([Environment]::GetEnvironmentVariable($name, "Process") -ne $null) {
                throw "Environment value remains."
            }
        }
        catch {
            [void]$cleanupFailureCodes.Add("ENVIRONMENT_CLEANUP_FAILED")
        }
    }
    foreach ($pointer in @($bootstrapBstr, $migratorBstr)) {
        if ($pointer -ne [IntPtr]::Zero) {
            try {
                [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer)
            }
            catch {
                [void]$cleanupFailureCodes.Add("MEMORY_CLEANUP_FAILED")
            }
        }
    }
    foreach ($secure in @($bootstrapSecure, $migratorSecure)) {
        if ($secure) {
            try {
                $secure.Dispose()
            }
            catch {
                [void]$cleanupFailureCodes.Add("SECURESTRING_CLEANUP_FAILED")
            }
        }
    }
    $plainBootstrapPassword = $null
    $plainMigratorPassword = $null

    # Remove the bootstrap secret even after a failed setup. Exact path only.
    if ($runDirectoryCreated -and $runRoot -and $bootstrapPasswordFile) {
        try {
            $secretFullPath = [IO.Path]::GetFullPath($bootstrapPasswordFile)
            $finalTempRoot = (Resolve-Path -LiteralPath $env:TEMP).Path
            Assert-NoReparsePointsInPath $env:TEMP
            Assert-NoReparsePointsInPath $expectedTempRoot
            if (-not [string]::Equals(
                $finalTempRoot,
                (Resolve-Path -LiteralPath $expectedTempRoot).Path,
                [StringComparison]::OrdinalIgnoreCase
            )) {
                throw "Refusing secret cleanup: TEMP no longer resolves to the expected directory."
            }
            $expectedFinalRunRoot = [IO.Path]::GetFullPath(
                (Join-Path $finalTempRoot "proofpilot-it\$runId")
            )
            if (-not [string]::Equals(
                [IO.Path]::GetFullPath($runRoot),
                $expectedFinalRunRoot,
                [StringComparison]::OrdinalIgnoreCase
            )) {
                throw "Refusing secret cleanup: run directory is no longer the expected child."
            }
            Assert-NoReparsePointsInPath $finalTempRoot
            Assert-NoReparsePointsInPath $runParent
            Assert-CurrentUserOnlyDirectoryAcl $runParent $currentSid "Run-parent"
            Assert-NoReparsePointsInPath $runRoot
            Assert-CurrentUserOnlyDirectoryAcl $runRoot $currentSid "Run-directory"
            if ([IO.Path]::GetDirectoryName($secretFullPath) -ne
                [IO.Path]::GetFullPath($runRoot) -or
                [IO.Path]::GetFileName($secretFullPath) -ne "bootstrap-password") {
                throw "Refusing secret cleanup outside the exact run directory."
            }
            $secretItem = Get-OptionalLiteralItem $secretFullPath
            if ($null -ne $secretItem) {
                if (($secretItem.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) {
                    throw "Refusing to delete a reparse-point secret path."
                }
                if ($secretItem.PSIsContainer) {
                    throw "Refusing to delete a non-file secret path."
                }
                Assert-CurrentUserOnlySecretFileAcl $secretFullPath $currentSid
                Remove-Item -LiteralPath $secretFullPath -Force -ErrorAction Stop
                if ($null -ne (Get-OptionalLiteralItem $secretFullPath)) {
                    throw "Bootstrap secret deletion could not be confirmed."
                }
            }
        }
        catch {
            [void]$cleanupFailureCodes.Add("BOOTSTRAP_SECRET_CLEANUP_FAILED")
        }
    }
}
if ($null -ne $originalSetupError -or $cleanupFailureCodes.Count -gt 0) {
    $failureCategory = "Unknown"
    $failureType = "None"
    if ($null -ne $originalSetupError) {
        $failureCategory = [string]$originalSetupError.CategoryInfo.Category
        $failureType = $originalSetupError.Exception.GetType().Name
    }
    $cleanupSummary = "none"
    if ($cleanupFailureCodes.Count -gt 0) {
        $cleanupSummary = ($cleanupFailureCodes | Select-Object -Unique) -join ","
    }
    throw "Setup failed (original category: $failureCategory, type: $failureType; cleanup codes: $cleanupSummary). Original details are suppressed."
}
```

The setup `catch` retains the original error record until the `finally` cleanup is complete. Each independent environment, memory, SecureString, and exact-path secret cleanup is attempted separately; cleanup failures are accumulated as fixed safe codes. The final failure reports the original error category/type separately from cleanup codes, without emitting raw exception text, secret values, connection strings, or environment contents, so a cleanup failure cannot replace the original setup failure.

The official PostgreSQL image entrypoint reads `POSTGRES_PASSWORD_FILE` during initial cluster setup and applies the password to the bootstrap role. Do not remove the host file based on `pg_isready` alone: the entrypoint temporarily starts a server while processing initialization. The setup waits for the image's `PostgreSQL init process complete; ready for start up.` marker, then separately waits for `pg_isready` on the final server. Only after both conditions does it unlink the host file, before role/database provisioning. At that point the entrypoint has completed initialization and will not reread the host file; removing the host path cannot interrupt that completed initialization. If the pinned image does not emit this marker, or the host filesystem refuses the unlink while the read-only bind mount exists, stop rather than weakening the mount or forcing an unmount. The `finally` block retries removal only for the exact bootstrap file path inside this run directory after rechecking TEMP/run-directory identity, reparse-point absence, directory ACLs, and the secret file's owner-only read ACL; it verifies that the file is absent and verifies process connection/password variables were cleared. Any path/ACL-validation, environment cleanup, `Remove-Item`, or post-delete verification error is a failed cleanup: setup must be reported as failed and deletion as unconfirmed, never as success. Unlinking is not secure erasure: filesystem journaling, snapshots, backups, SSD wear-leveling, and host monitoring may retain recoverable traces.

If exact-path validation blocks cleanup or PowerShell reports a deletion error, do not use wildcards, alter ACLs broadly, follow a reparse point, or remove the run directory. If the read-only bind mount is preventing unlink, first follow only section 12's exact container identity checks and stop that exact container; verify it is absent, but pause before section 12's TEMP-directory removal. Then, in a new PowerShell session, rederive and verify the current user's expected TEMP root and the exact run-ID child; reuse the section-7 helpers, confirm the `proofpilot-it` parent and run directory have the reviewed ACL, and confirm the secret is the direct non-reparse-point file named `bootstrap-password`. Only if every check passes may the owner retry deletion of that single file and verify `Get-OptionalLiteralItem` returns no item. If any identity, ACL, or path check fails, stop and have the owner investigate without deleting or weakening the check.

The following is a manual recovery pattern, not an automatic fallback. Run it only after the original cleanup has failed and the owner has confirmed the run ID. In the new session, define the path/ACL/item-check helpers exactly as in section 7 before running this block. It deletes nothing unless TEMP, run ID, exact child path, reparse-point checks, directory ACLs, file ownership, and the read-only file ACL all match:

```powershell
$ErrorActionPreference = "Stop"
$runId = "__CONFIRMED_32_LOWERCASE_HEX_RUN_ID__"
if ($runId -notmatch '^[0-9a-f]{32}$') { throw "Invalid recovery run ID." }
$localAppData = [Environment]::GetFolderPath(
    [Environment+SpecialFolder]::LocalApplicationData
)
$expectedTempRoot = Join-Path $localAppData "Temp"
if (-not (Test-Path -LiteralPath $env:TEMP -PathType Container) -or
    -not (Test-Path -LiteralPath $expectedTempRoot -PathType Container)) {
    throw "Expected per-user TEMP directory is unavailable."
}
Assert-NoReparsePointsInPath $env:TEMP
Assert-NoReparsePointsInPath $expectedTempRoot
$tempRoot = (Resolve-Path -LiteralPath $env:TEMP).Path
$resolvedExpectedTempRoot = (Resolve-Path -LiteralPath $expectedTempRoot).Path
if (-not [string]::Equals(
    $tempRoot,
    $resolvedExpectedTempRoot,
    [StringComparison]::OrdinalIgnoreCase
)) {
    throw "TEMP does not resolve to the expected per-user directory."
}
$runRoot = [IO.Path]::GetFullPath(
    (Join-Path (Join-Path $tempRoot "proofpilot-it") $runId)
)
$expectedRunRoot = [IO.Path]::GetFullPath(
    (Join-Path (Join-Path $resolvedExpectedTempRoot "proofpilot-it") $runId)
)
if (-not [string]::Equals(
    $runRoot,
    $expectedRunRoot,
    [StringComparison]::OrdinalIgnoreCase
)) {
    throw "Run directory is not the exact dedicated TEMP child."
}
$currentSid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
Assert-CurrentUserOnlyDirectoryAcl `
    (Join-Path $tempRoot "proofpilot-it") $currentSid "Run-parent"
Assert-CurrentUserOnlyDirectoryAcl $runRoot $currentSid "Run-directory"
Assert-NoReparsePointsInPath $runRoot
$secretPath = Join-Path $runRoot "bootstrap-password"
if ([IO.Path]::GetDirectoryName([IO.Path]::GetFullPath($secretPath)) -ne $runRoot -or
    [IO.Path]::GetFileName($secretPath) -ne "bootstrap-password") {
    throw "Secret path is not the exact direct child."
}
 $secretItem = Get-OptionalLiteralItem $secretPath
if ($null -ne $secretItem) {
    if ($secretItem.PSIsContainer) {
        throw "Secret path exists but is not a regular file."
    }
    $acl = Get-Acl -LiteralPath $secretPath
    $ownerSid = $acl.GetOwner([Security.Principal.SecurityIdentifier]).Value
    $ruleSid = $null
    if ($acl.Access.Count -eq 1) {
        $ruleSid = $acl.Access[0].IdentityReference.Translate(
            [Security.Principal.SecurityIdentifier]
        ).Value
    }
    $readRights = [int][Security.AccessControl.FileSystemRights]::Read
    $synchronizeRights = [int][Security.AccessControl.FileSystemRights]::Synchronize
    $allowedSecretRights = $readRights -bor $synchronizeRights
    $actualSecretRights = 0
    if ($acl.Access.Count -eq 1) {
        $actualSecretRights = [int]$acl.Access[0].FileSystemRights
    }
    $hasRequiredReadRights =
        ($actualSecretRights -band $readRights) -eq $readRights
    $hasOnlyAllowedRights =
        ($actualSecretRights -band $allowedSecretRights) -eq $actualSecretRights
    if (($secretItem.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0 -or
        $ownerSid -ne $currentSid -or $acl.Access.Count -ne 1 -or
        $ruleSid -ne $currentSid -or
        $acl.Access[0].AccessControlType -ne
            [Security.AccessControl.AccessControlType]::Allow -or
        $acl.Access[0].IsInherited -or
        -not $hasRequiredReadRights -or -not $hasOnlyAllowedRights -or
        $acl.Access[0].InheritanceFlags -ne
            [Security.AccessControl.InheritanceFlags]::None -or
        $acl.Access[0].PropagationFlags -ne
            [Security.AccessControl.PropagationFlags]::None) {
        throw "Secret identity or ACL does not match; manual deletion refused."
    }
    Remove-Item -LiteralPath $secretPath -Force -ErrorAction Stop
    if ($null -ne (Get-OptionalLiteralItem $secretPath)) {
        throw "Secret deletion remains unconfirmed."
    }
}
if ($null -ne (Get-OptionalLiteralItem $secretPath)) {
    throw "Secret path remains after recovery attempt."
}
```

The script writes no secret to the manifest or command arguments. The mounted secret path, labels, and exact network attachment may be inspected; never inspect `.Config.Env` or container process environments. `SecureString`, ACLs, BSTR clearing, and environment cleanup reduce exposure but cannot protect against local administrators, process-memory inspection, endpoint monitoring, or host malware. Resource cleanup is a separate, exact-name operation in section 12; the `finally` block above cleans secret material but intentionally leaves a successfully created database available for approved tests.

## 8. Migration procedures

### A. Fresh database

1. Preflight Docker, cached image, port, exact run names, and secret ACL.
2. Create only the exact internal network and container.
3. Wait for the image initialization-complete marker, then final-server readiness.
4. Delete only the exact host bootstrap file; if unlink fails, stop and do not weaken the read-only mount.
5. Run the canonical section-3 `provisioning.sql` exactly once with the bootstrap role, then set the three login-role passwords securely.
6. Run the host identity script.
7. Stage all 13 reviewed migrations plus `migration_lock.toml` under the exact run directory, complete and approve the SHA-256 manifest, then apply them using the temporary full-migration config. Any placeholder or mismatch blocks migration.

### B. Legacy fixture

Apply migrations 1 through 9. The fixture checkpoint is after `20261216020000_evidence_insert_guard` and before `20261216030000_verification_idempotency`.

Use the separately staged `legacy-migrations` directory containing exactly the first nine migration directories and the reviewed lock file. The temporary config must validate the complete approved manifest and each exact prefix hash before it can expose this migration path; directory-name matching alone is insufficient.

At that checkpoint:

- `attempt` already exists and is non-null.
- `requestedByUserId`, `idempotencyKey`, and `requestHash` do not exist.
- `executionLeaseToken` and `executionLeaseExpiresAt` do not exist.
- The evidence insert trigger requires a valid current submission/task fixture.

Construct parent records in FK order using fresh synthetic UUIDs. The following column-by-column reconciliation is against the initial migration and Prisma models, with the checkpoint-specific `Task.archivedAt` from migration 2 and `VerificationRun.attempt` from migration 5:

The initial migration stores Prisma `DateTime` fields as `TIMESTAMP(3)` without time zone. The fixture's `TIMESTAMP` literals therefore match the declared type and millisecond precision; do not change them to `TIMESTAMPTZ`. Later upload, reconciliation, and verification lease-expiry columns are also added as nullable `TIMESTAMP(3)` values.

- `User`: include the required `id`, unique synthetic `email`, `displayName`, and `updatedAt`; `createdAt` has a database default.
- `Workspace`: include `id`, `name`, `createdByUserId`, and `updatedAt`; `createdByUserId` references the inserted user, and `createdAt` defaults.
- `WorkspaceMember`: include `id`, `workspaceId`, `userId`, and `role='OWNER'`; `role` is the `WorkspaceRole` enum, `joinedAt` defaults, `disabledAt` is nullable, and the `(workspaceId,userId)` pair is unique.
- `Task`: include `id`, `workspaceId`, `title`, `createdByUserId`, `currentRevision=1`, `status='DRAFT'`, `archivedAt=NULL`, and `updatedAt`. `status` is `TaskStatus`; description/objective, priority, and timestamps have defaults, and nullable assignee/due date are omitted. The creator is the active workspace member.
- `AcceptanceCriterion`: include `id`, `taskId`, `revision=1`, `title`, `expectedCondition`, `displayOrder=1`, and `updatedAt`. Description, validation instructions, `required`, and `createdAt` have defaults; `(taskId,revision,displayOrder)` is unique.
- `Submission`: include `id`, `taskId`, `version=1`, `criteriaRevision=1`, and `submittedByUserId`; `submittedAt` defaults. Its task/user foreign keys point to the inserted records, and `(taskId,version)` is unique.
- Guard-check `Evidence`: include the required identity/path/name/MIME/size/status fields. `uploadStatus='PENDING'` is an `UploadStatus` enum value, `fileSize=1` satisfies the positive-size check, the fake `storagePath` is unique, and nullable hash plus extraction/timestamp columns use their defaults. No object is uploaded.
- `VerificationRun`: include every required checkpoint field: `id`, `submissionId`, `attempt=1`, `provider`, `model`, `mode='DEMO'`, `status='COMPLETED'`, `summary`, `schemaVersion`, and `promptVersion`. `mode` and `status` are `AssessmentMode` and `RunStatus` enum values. This fixture explicitly supplies `startedAt` and `completedAt` so their preservation can be checked; `errorCode` is nullable and omitted. `attempt` is non-null and must be positive. Its submission foreign key points to the fixture submission, and the fresh run ID plus first attempt avoids the primary/unique constraints.

The migration executor owns the tables and may insert the fixture despite RLS being enabled; do not use the runtime connection for fixture creation. All `updatedAt` columns are explicitly supplied because Prisma's `@updatedAt` is an ORM behavior, not a PostgreSQL default. The legacy `VerificationRun` references only its `Submission`; no `CriterionResult`, `ResultEvidence`, or `Evidence` row is required for that run.

Generate the seven nonsecret fixture UUIDs once in the owner-controlled PowerShell session and keep them in memory for the fixture run; do not rely on psql `\gset` variables surviving separate `psql` processes. Pass every UUID needed by each script explicitly with `psql -v`, including the same `submission_id` and `user_id` to each isolated trigger test, `submission_id` to the parent assertion, and `run_id` plus `submission_id` to the post-migration check. For example:

```powershell
$fixtureIds = @{
    user_id = [guid]::NewGuid().ToString()
    workspace_id = [guid]::NewGuid().ToString()
    member_id = [guid]::NewGuid().ToString()
    task_id = [guid]::NewGuid().ToString()
    criterion_id = [guid]::NewGuid().ToString()
    submission_id = [guid]::NewGuid().ToString()
    run_id = [guid]::NewGuid().ToString()
}
psql -X -f $fixtureSqlPath `
    -v "user_id=$($fixtureIds.user_id)" `
    -v "workspace_id=$($fixtureIds.workspace_id)" `
    -v "member_id=$($fixtureIds.member_id)" `
    -v "task_id=$($fixtureIds.task_id)" `
    -v "criterion_id=$($fixtureIds.criterion_id)" `
    -v "submission_id=$($fixtureIds.submission_id)" `
    -v "run_id=$($fixtureIds.run_id)" `
    -v ON_ERROR_STOP=1
if ($LASTEXITCODE -ne 0) { throw "Legacy fixture process failed." }
```

Add only the variables used by each later script, and check each native psql exit code. These UUIDs are not credentials; never pass passwords this way.

The following illustrative psql fixture uses PostgreSQL's built-in `gen_random_uuid()` for temporary Evidence IDs and only schema columns present at this checkpoint. Execute it only after owner approval, in the staged disposable database:

```sql
\set ON_ERROR_STOP on

INSERT INTO public."User" ("id", "email", "displayName", "updatedAt")
VALUES (:'user_id'::uuid, 'legacy-' || :'user_id' || '@example.invalid',
        'Synthetic legacy user', CURRENT_TIMESTAMP);
INSERT INTO public."Workspace" ("id", "name", "createdByUserId", "updatedAt")
VALUES (:'workspace_id'::uuid, 'Synthetic legacy workspace',
        :'user_id'::uuid, CURRENT_TIMESTAMP);
INSERT INTO public."WorkspaceMember" ("id", "workspaceId", "userId", "role")
VALUES (:'member_id'::uuid, :'workspace_id'::uuid, :'user_id'::uuid, 'OWNER');
INSERT INTO public."Task"
  ("id", "workspaceId", "title", "createdByUserId", "currentRevision",
   "status", "archivedAt", "updatedAt")
VALUES
  (:'task_id'::uuid, :'workspace_id'::uuid, 'Synthetic legacy task',
   :'user_id'::uuid, 1, 'DRAFT', NULL, CURRENT_TIMESTAMP);
INSERT INTO public."AcceptanceCriterion"
  ("id", "taskId", "revision", "title", "expectedCondition",
   "displayOrder", "updatedAt")
VALUES
  (:'criterion_id'::uuid, :'task_id'::uuid, 1, 'Synthetic criterion',
   'Synthetic condition', 1, CURRENT_TIMESTAMP);
INSERT INTO public."Submission"
  ("id", "taskId", "version", "criteriaRevision", "submittedByUserId")
VALUES
  (:'submission_id'::uuid, :'task_id'::uuid, 1, 1, :'user_id'::uuid);

-- Success case: a PENDING evidence insert should pass the guard. Roll it back;
-- no Storage object is created and no temporary Evidence row is left behind.
BEGIN;
INSERT INTO public."Evidence"
  ("id", "submissionId", "uploadedByUserId", "storagePath", "fileName",
   "mimeType", "fileSize", "uploadStatus")
VALUES
  (gen_random_uuid(), :'submission_id'::uuid, :'user_id'::uuid,
   'integration-test/' || :'user_id' || '/guard-check.txt',
   'guard-check.txt', 'text/plain', 1, 'PENDING');
ROLLBACK;

INSERT INTO public."VerificationRun"
  ("id", "submissionId", "attempt", "provider", "model", "mode", "status",
   "summary", "schemaVersion", "promptVersion", "startedAt", "completedAt")
VALUES
  (:'run_id'::uuid, :'submission_id'::uuid, 1, 'test', 'test-model',
   'DEMO', 'COMPLETED', 'Synthetic legacy run', 'test-v1', 'test-v1',
   TIMESTAMP '2026-12-17 00:00:00', TIMESTAMP '2026-12-17 00:00:01');
```

Confirm the success-case insert returns successfully before rollback. Test each negative condition in a separate transaction and roll it back. The following pattern proves the guard's exact check-violation message without leaving a changed parent row or Evidence row. Replace the unique path for each case; use one case with a mismatched submission revision and a separate case with an ineligible task:

Run each negative case and the parent-fixture assertion in its own noninteractive `psql -X -f` process with `ON_ERROR_STOP=1`. When the expected trigger error is caught, execution reaches the explicit `ROLLBACK`. If an unexpected error stops the script first, process teardown rolls back the still-open transaction. Do not leave an interactive session holding an aborted transaction; if running a block interactively, issue `ROLLBACK` immediately after any error.

Each such process must receive its inputs explicitly, for example `psql -X -f $negativeCaseSql -v "submission_id=$($fixtureIds.submission_id)" -v "user_id=$($fixtureIds.user_id)" -v "task_id=$($fixtureIds.task_id)" -v ON_ERROR_STOP=1` for the ineligible-task variant; omit `task_id` only where it is unused. Use the same pattern for the revision failure and parent assertion, passing the variables referenced by that script.

```sql
\set ON_ERROR_STOP on
BEGIN;
SELECT set_config('proofpilot.it.submission_id', :'submission_id', true);
SELECT set_config('proofpilot.it.user_id', :'user_id', true);
UPDATE public."Submission"
SET "criteriaRevision" = 2
WHERE "id" = :'submission_id'::uuid;

DO $expect_revision_rejection$
BEGIN
  BEGIN
    INSERT INTO public."Evidence"
      ("id", "submissionId", "uploadedByUserId", "storagePath", "fileName",
       "mimeType", "fileSize", "uploadStatus")
    VALUES
      (gen_random_uuid(),
       current_setting('proofpilot.it.submission_id')::uuid,
       current_setting('proofpilot.it.user_id')::uuid,
       'integration-test/' || current_setting('proofpilot.it.user_id') ||
         '/guard-revision-failure.txt',
       'guard-revision-failure.txt', 'text/plain', 1, 'PENDING');
    RAISE EXCEPTION USING
      ERRCODE = 'P0001',
      MESSAGE = 'expected evidence revision guard rejection was not raised';
  EXCEPTION WHEN check_violation THEN
    IF SQLERRM <>
       'evidence may only be reserved as PENDING for a current eligible task submission' THEN
      RAISE;
    END IF;
  END;
END;
$expect_revision_rejection$;
ROLLBACK;
```

For the ineligible-task variant, use a separate `BEGIN`/`ROLLBACK`; reapply both transaction-local `set_config` values, update that fixture task to `status='VERIFIED'` before the `DO` block, and use a distinct fake path and block label. The task status is a valid `TaskStatus` enum but is outside the guard allowlist. Catch only `check_violation` and require the same exact trigger message; any unexpected insert success or unrelated constraint failure must fail the test. The changes and attempted insert are rolled back together. Do not retain diagnostic connection details.

```sql
\set ON_ERROR_STOP on
BEGIN;
SELECT set_config('proofpilot.it.submission_id', :'submission_id', true);
SELECT set_config('proofpilot.it.user_id', :'user_id', true);
UPDATE public."Task"
SET "status" = 'VERIFIED'
WHERE "id" = :'task_id'::uuid;

DO $expect_ineligible_rejection$
BEGIN
  BEGIN
    INSERT INTO public."Evidence"
      ("id", "submissionId", "uploadedByUserId", "storagePath", "fileName",
       "mimeType", "fileSize", "uploadStatus")
    VALUES
      (gen_random_uuid(),
       current_setting('proofpilot.it.submission_id')::uuid,
       current_setting('proofpilot.it.user_id')::uuid,
       'integration-test/' || current_setting('proofpilot.it.user_id') ||
         '/guard-ineligible-failure.txt',
       'guard-ineligible-failure.txt', 'text/plain', 1, 'PENDING');
    RAISE EXCEPTION USING
      ERRCODE = 'P0001',
      MESSAGE = 'expected evidence eligibility guard rejection was not raised';
  EXCEPTION WHEN check_violation THEN
    IF SQLERRM <>
       'evidence may only be reserved as PENDING for a current eligible task submission' THEN
      RAISE;
    END IF;
  END;
END;
$expect_ineligible_rejection$;
ROLLBACK;
```

The legacy `VerificationRun` has a foreign key only to `Submission`; it does not require Evidence. Insert it with a fresh ID, `attempt=1`, valid submission ID, provider/model, `mode='DEMO'`, `status='COMPLETED'`, schema/prompt versions, and a completion time. Do not populate later idempotency or execution-lease fields because those columns do not exist at this checkpoint.

Fail closed if the parent fixture does not match the evidence guard's eligibility predicate, required foreign-key structure, active owner membership, and criterion revision. The transaction is read-only apart from a transaction-local test setting and is rolled back:

```sql
BEGIN;
SELECT set_config('proofpilot.it.submission_id', :'submission_id', true);
DO $legacy_parent_check$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM public."Submission" s
    JOIN public."Task" t ON t."id" = s."taskId"
    JOIN public."Workspace" w ON w."id" = t."workspaceId"
    JOIN public."User" u ON u."id" = s."submittedByUserId"
    JOIN public."WorkspaceMember" wm
      ON wm."workspaceId" = w."id" AND wm."userId" = u."id"
    JOIN public."AcceptanceCriterion" c
      ON c."taskId" = t."id" AND c."revision" = t."currentRevision"
    WHERE s."id" = current_setting('proofpilot.it.submission_id')::uuid
      AND s."criteriaRevision" = t."currentRevision"
      AND t."currentRevision" = 1
      AND t."archivedAt" IS NULL
      AND t."status" IN ('DRAFT', 'IN_PROGRESS', 'NEEDS_CHANGES')
      AND wm."disabledAt" IS NULL
      AND wm."role" = 'OWNER'
      AND w."createdByUserId" = u."id"
      AND t."createdByUserId" = u."id"
  ) THEN
    RAISE EXCEPTION 'Synthetic legacy parent fixture is not guard-eligible';
  END IF;
END;
$legacy_parent_check$;
ROLLBACK;
```

The verification-run fixture itself does not fire the Evidence trigger. To test that trigger at this checkpoint, separately attempt a synthetic `Evidence` INSERT inside a transaction and roll it back: use the same submission/uploader, a unique fake storage path, non-empty filename/MIME, `fileSize=1`, `uploadStatus='PENDING'`, and no Storage call. It must pass only because criteria revision matches, the task is not archived, and status is eligible. An invalid variant with a mismatched revision or ineligible task should be rejected. Do not leave those temporary evidence rows behind.

Then apply migrations 10 through 13. Verify the legacy row's ID, submission, `attempt=1`, provider/model, enum values, summary, schema/prompt versions, and completion time are preserved. Verify every new nullable idempotency/requester/execution-lease field is still NULL:

- `requestedByUserId IS NULL`
- `idempotencyKey IS NULL`
- `requestHash IS NULL`
- `executionLeaseToken IS NULL`
- `executionLeaseExpiresAt IS NULL`

Run this query in a new `psql` process and explicitly pass the same in-memory nonsecret `run_id` and `submission_id` with `-v`; psql variables do not survive between processes. The query must return exactly one row and every returned boolean must be `TRUE`; any false value or missing/duplicate row fails the compatibility check.

```sql
SELECT "id" = :'run_id'::uuid AS id_preserved,
       "submissionId" = :'submission_id'::uuid AS submission_preserved,
       "attempt" = 1 AS attempt_preserved,
       "provider" = 'test' AND "model" = 'test-model' AS provider_preserved,
       "mode" = 'DEMO' AND "status" = 'COMPLETED' AS enums_preserved,
       "summary" = 'Synthetic legacy run' AS summary_preserved,
       "schemaVersion" = 'test-v1' AND "promptVersion" = 'test-v1' AS versions_preserved,
       "startedAt" = TIMESTAMP '2026-12-17 00:00:00' AS start_time_preserved,
       "completedAt" = TIMESTAMP '2026-12-17 00:00:01' AS completion_time_preserved,
       "errorCode" IS NULL AS error_code_is_null,
       "requestedByUserId" IS NULL AS requester_is_null,
       "idempotencyKey" IS NULL AS idempotency_key_is_null,
       "requestHash" IS NULL AS request_hash_is_null,
       "executionLeaseToken" IS NULL AS lease_token_is_null,
       "executionLeaseExpiresAt" IS NULL AS lease_expiry_is_null
FROM public."VerificationRun"
WHERE "id" = :'run_id'::uuid;
```

### C. Migration preflight failure

Use a new run ID, port, network, container, and database. Run only the canonical section-3 `provisioning.sql` once. Deliberately set `proofpilot_runtime` to `BYPASSRLS` or create a role membership before migration 4. Applying migration 4 must raise the exact preflight exception and roll back migration 4. Discard the entire fresh environment; do not repair it or reuse migration history. The migration is transactional, but the earlier migrations may remain applied in that separate database.

## 9. PostgreSQL integration-test matrix

This section proves ordinary PostgreSQL behavior only. It does not prove Supabase Storage/Auth policy behavior or hosting-process termination.

| Area | Independent connections | Expected result |
|---|---:|---|
| RLS/workspace identity | 3+ | Same-workspace access; cross-workspace denial; disabled-member denial |
| Runtime privilege boundaries | 2+ | Narrow table/column grants; no DDL, DELETE, TRUNCATE, role creation, or app-table owner grants |
| Three upload slots | 4+ | Exactly three acquisitions succeed; one remains blocked |
| Upload lease expiry/fencing | 3+ | Expired lease can be reclaimed; stale token cannot release or finalize |
| Verification idempotency | 4+ | Same hash replay; different hash 409; one active run |
| Verification rate limiting | 11+ concurrent requests | Ten database-backed starts; eleventh denied; concurrent retry cannot duplicate |
| Execution lease recovery | 3+ | One worker takes an expired lease; stale completion affects zero rows |
| Reconciliation concurrency | 3+ | One worker claims a record; attempt/audit/terminal status remain atomic |
| Legacy migration rows | Migration owner + runtime | Legacy fields remain null and readable; no migration rewrites |

Tests must set `app.user_id` in the transaction-local setting and reset it at transaction boundaries. Independent `pg.Pool`/`pg.Client` instances are required for every race test.

## 10. Supabase-specific matrix

These checks require a separately approved local Supabase stack or disposable Supabase project; ordinary PostgreSQL results do not substitute for them.

The following remains separate from ordinary PostgreSQL:

- Storage `INSERT` for arbitrary, mismatched, oversized, wrong-MIME, stale-token, and expired-lease paths.
- Private bucket and signed download behavior.
- Same-workspace and cross-workspace Auth identities.
- PENDING uploader reconciliation reads versus STORED workspace-member reads.
- Absence of Storage update/delete policies.
- Auth JWT/RLS interaction.
- Storage ownership of `storage.objects` and `storage.buckets`.
- Deployment of the separate policy script only in an owner-approved disposable project.

## 11. Hosting hard-execution-limit test

This is a deployment-host verification gate and must not be inferred from either PostgreSQL concurrency results or route configuration.

Route declarations are not proof of hard termination:

- Upload: 30 seconds.
- Reconciliation: 60 seconds.
- Verification: 60 seconds.
- Upload lease: 120 seconds.
- Reconciliation lease: 300 seconds.
- Verification lease: 180 seconds.

The three-upload guarantee remains conditional until the actual hosting platform, plan, region, route configuration, and process termination behavior are verified.

Safe preview design:

1. Use synthetic private evidence and a synthetic Storage upload in an owner-approved preview deployment.
2. Force the platform handler to sleep or wait past the platform limit without producing external side effects.
3. Record the platform’s actual wall-clock termination or last observed success.
4. Inspect whether the process, client request, and Storage SDK continue after the platform response.
5. From a second uploader, acquire a slot after the database lease expires and attempt an exact-token mismatch.
6. Verify stale finalization and stale Storage writes are rejected.
7. Race four synthetic uploads and prove no more than three database slot claims are active.
8. Repeat at the reconciliation route limit with a synthetic Storage read and verify the 300-second reconciliation lease is not assumed to survive route termination.

This is hosting evidence, not PostgreSQL evidence. PostgreSQL concurrency tests prove database serialization; they do not prove a platform kills an upload handler at 30 seconds.

## 12. Cleanup and exact resources

Run cleanup only for the run being discarded. Before any Docker inspection or mutation, verify the current context and endpoint against the exact owner-approved local Docker Desktop values established in section 2; reject remote, SSH, TCP, unknown, and mismatched endpoints. Validate the generated run ID and exact names first. `$allowContainerAlreadyAbsent` must remain false unless the owner has independently confirmed the exact run container was never created or was already stopped and auto-removed; this explicit exception is only for network-only recovery. The inspection commands below return only the container name, run label, network name, internal flag, and connected container names; do not inspect environment variables or dump full Docker configuration.

```powershell
$ErrorActionPreference = "Stop"
$approvedDockerContextName = "desktop-linux"
$approvedDockerEndpoint = "npipe:////./pipe/dockerDesktopLinuxEngine"
$allowContainerAlreadyAbsent = $false
if ($runId -notmatch '^[0-9a-f]{32}$' -or
    $container -ne "proofpilot-it-pg16-$runId" -or
    $network -ne "proofpilot-it-net-$runId") {
    throw "Refusing cleanup: run ID or exact resource name mismatch."
}
function Assert-ApprovedLocalDockerContext {
    if ($env:DOCKER_HOST -ne $null -or $env:DOCKER_CONTEXT -ne $null) {
        throw "Docker endpoint environment overrides are not allowed."
    }
    if ($approvedDockerContextName -like "__OWNER_*__" -or
        $approvedDockerEndpoint -like "__OWNER_*__" -or
        $approvedDockerEndpoint -match '(?i)^(tcp|ssh)://') {
        throw "An owner-approved local Docker Desktop context and endpoint are required."
    }

    $activeContext = docker context show
    if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace($activeContext)) {
        throw "Could not verify the active Docker context."
    }
    $activeContext = $activeContext.Trim()
    if ($activeContext -cne $approvedDockerContextName) {
        throw "The active Docker context does not match the owner-approved context."
    }

    $activeEndpoint = docker context inspect $activeContext --format '{{.Endpoints.docker.Host}}'
    if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace($activeEndpoint)) {
        throw "Could not verify the Docker endpoint."
    }
    $activeEndpoint = $activeEndpoint.Trim()
    if ($activeEndpoint -notmatch '(?i)^(npipe|unix)://' -or
        $activeEndpoint -cne $approvedDockerEndpoint) {
        throw "The Docker endpoint is not the exact owner-approved local endpoint."
    }
}
function Get-ExactDockerMatches {
    param(
        [Parameter(Mandatory = $true)]
        [ValidateSet("container", "network")]
        [string]$Kind,
        [Parameter(Mandatory = $true)]
        [string]$ExpectedName
    )

    Assert-ApprovedLocalDockerContext
    if ($Kind -eq "container") {
        $candidateNames = docker --context $approvedDockerContextName container ls -a --format "{{.Names}}"
    }
    else {
        $candidateNames = docker --context $approvedDockerContextName network ls --format "{{.Name}}"
    }
    if ($LASTEXITCODE -ne 0) {
        throw "Docker resource enumeration failed."
    }
    $exactMatches = @(
        $candidateNames |
            ForEach-Object { ([string]$_).Trim().TrimStart("/") } |
            Where-Object { $_ -ceq $ExpectedName }
    )
    return $exactMatches
}
function Assert-NoReparsePointsInPath([string]$Path) {
    $cursor = [IO.DirectoryInfo]::new([IO.Path]::GetFullPath($Path))
    while ($null -ne $cursor) {
        $item = Get-Item -LiteralPath $cursor.FullName -Force -ErrorAction Stop
        if (($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) {
            throw "Refusing cleanup through a reparse point."
        }
        if ([string]::Equals(
            $cursor.FullName,
            $cursor.Root.FullName,
            [StringComparison]::OrdinalIgnoreCase
        )) {
            break
        }
        $cursor = $cursor.Parent
    }
}
function Assert-CurrentUserOnlyDirectoryAcl(
    [string]$Path,
    [string]$CurrentSid,
    [string]$Purpose
) {
    $acl = Get-Acl -LiteralPath $Path
    $ownerSid = $acl.GetOwner([Security.Principal.SecurityIdentifier]).Value
    $expectedInheritance = [Security.AccessControl.InheritanceFlags]::ContainerInherit -bor
        [Security.AccessControl.InheritanceFlags]::ObjectInherit
    if ($acl.Access.Count -ne 1 -or $ownerSid -ne $CurrentSid) {
        throw "$Purpose ACL has an unexpected owner or identity."
    }
    $rule = $acl.Access[0]
    $ruleSid = $rule.IdentityReference.Translate(
        [Security.Principal.SecurityIdentifier]
    ).Value
    if ($ruleSid -ne $CurrentSid -or
        $rule.AccessControlType -ne [Security.AccessControl.AccessControlType]::Allow -or
        $rule.IsInherited -or
        $rule.FileSystemRights -ne [Security.AccessControl.FileSystemRights]::FullControl -or
        $rule.InheritanceFlags -ne $expectedInheritance -or
        $rule.PropagationFlags -ne [Security.AccessControl.PropagationFlags]::None) {
        throw "$Purpose ACL has unexpected permissions."
    }
}
function Assert-CurrentUserOnlySecretFileAcl(
    [string]$Path,
    [string]$CurrentSid
) {
    $acl = Get-Acl -LiteralPath $Path
    $ownerSid = $acl.GetOwner([Security.Principal.SecurityIdentifier]).Value
    $ruleSid = $null
    if ($acl.Access.Count -eq 1) {
        $ruleSid = $acl.Access[0].IdentityReference.Translate(
            [Security.Principal.SecurityIdentifier]
        ).Value
    }
    $readRights = [int][Security.AccessControl.FileSystemRights]::Read
    $synchronizeRights = [int][Security.AccessControl.FileSystemRights]::Synchronize
    $allowedSecretRights = $readRights -bor $synchronizeRights
    $actualSecretRights = 0
    if ($acl.Access.Count -eq 1) {
        $actualSecretRights = [int]$acl.Access[0].FileSystemRights
    }
    $hasRequiredReadRights =
        ($actualSecretRights -band $readRights) -eq $readRights
    $hasOnlyAllowedRights =
        ($actualSecretRights -band $allowedSecretRights) -eq $actualSecretRights
    if ($acl.Access.Count -ne 1 -or $ownerSid -ne $CurrentSid -or
        $ruleSid -ne $CurrentSid -or
        $acl.Access[0].AccessControlType -ne
            [Security.AccessControl.AccessControlType]::Allow -or
        $acl.Access[0].IsInherited -or
        -not $hasRequiredReadRights -or -not $hasOnlyAllowedRights -or
        $acl.Access[0].InheritanceFlags -ne
            [Security.AccessControl.InheritanceFlags]::None -or
        $acl.Access[0].PropagationFlags -ne
            [Security.AccessControl.PropagationFlags]::None) {
        throw "Bootstrap secret ACL verification failed."
    }
}

$containerMatches = @(Get-ExactDockerMatches -Kind container -ExpectedName $container)
if ($containerMatches.Count -gt 1) {
    throw "Refusing cleanup: multiple exact container-name matches were returned."
}
$networkMatches = @(Get-ExactDockerMatches -Kind network -ExpectedName $network)
if ($networkMatches.Count -ne 1) {
    throw "Refusing cleanup: the exact run-specific network must match exactly once."
}

$networkInfo = docker --context $approvedDockerContextName network inspect --format `
    '{{.Name}}|{{.Internal}}|{{index .Labels "proofpilot.it.run"}}|{{range $id, $attached := .Containers}}{{$attached.Name}};{{end}}' $network
if ($LASTEXITCODE -ne 0) {
    throw "Refusing cleanup: exact network inspection failed."
}

if ($containerMatches.Count -eq 1) {
    Assert-ApprovedLocalDockerContext
    $containerInfo = docker --context $approvedDockerContextName container inspect --format `
        '{{.Name}}|{{index .Config.Labels "proofpilot.it.run"}}|{{range $networkName, $network := .NetworkSettings.Networks}}{{$networkName}};{{end}}' $container
    if ($LASTEXITCODE -ne 0 -or
        $containerInfo -ne "/$container|$runId|$network;") {
        throw "Refusing cleanup: exact container label or network attachment mismatch."
    }

    if ($LASTEXITCODE -ne 0 -or
        $networkInfo -ne "$network|true|$runId|$container;") {
        throw "Refusing cleanup: network label, internal status, or membership mismatch."
    }

    Assert-ApprovedLocalDockerContext
    docker --context $approvedDockerContextName container stop $container | Out-Null
    if ($LASTEXITCODE -ne 0) {
        throw "Exact disposable container did not stop."
    }
}
elseif (-not $allowContainerAlreadyAbsent) {
    throw "Refusing cleanup: exact container is absent without explicit network-only recovery approval."
}
elseif ($networkInfo -ne "$network|true|$runId|") {
    throw "Refusing network-only recovery: exact network is not empty or its identity changed."
}

$containerAfterStop = @(Get-ExactDockerMatches -Kind container -ExpectedName $container)
if ($containerAfterStop.Count -ne 0) {
    throw "Refusing network removal: exact container is not confirmed absent."
}

$networkAfterStop = docker --context $approvedDockerContextName network inspect --format `
    '{{.Name}}|{{.Internal}}|{{index .Labels "proofpilot.it.run"}}|{{range $id, $attached := .Containers}}{{$attached.Name}};{{end}}' $network
if ($LASTEXITCODE -ne 0 -or $networkAfterStop -ne "$network|true|$runId|") {
    throw "Refusing network removal: exact network is not empty or its identity changed."
}
Assert-ApprovedLocalDockerContext
docker --context $approvedDockerContextName network rm $network
if ($LASTEXITCODE -ne 0) {
    throw "Exact disposable network cleanup failed."
}
$networkAfterRemoval = @(Get-ExactDockerMatches -Kind network -ExpectedName $network)
if ($networkAfterRemoval.Count -ne 0) {
    throw "Exact run-specific network is not confirmed absent."
}

$localAppData = [Environment]::GetFolderPath(
    [Environment+SpecialFolder]::LocalApplicationData
)
$expectedTempRoot = Join-Path $localAppData "Temp"
if (-not (Test-Path -LiteralPath $env:TEMP -PathType Container) -or
    -not (Test-Path -LiteralPath $expectedTempRoot -PathType Container)) {
    throw "Refusing cleanup: expected per-user TEMP path is unavailable."
}
Assert-NoReparsePointsInPath $env:TEMP
Assert-NoReparsePointsInPath $expectedTempRoot
$tempRoot = (Resolve-Path -LiteralPath $env:TEMP).Path
$resolvedExpectedTempRoot = (Resolve-Path -LiteralPath $expectedTempRoot).Path
if (-not [string]::Equals(
    $tempRoot,
    $resolvedExpectedTempRoot,
    [StringComparison]::OrdinalIgnoreCase
)) {
    throw "Refusing cleanup: TEMP does not resolve to the expected directory."
}
Assert-NoReparsePointsInPath $tempRoot
$currentSid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$runParent = Join-Path $tempRoot "proofpilot-it"
if (-not (Test-Path -LiteralPath $runParent -PathType Container)) {
    throw "Refusing cleanup: dedicated run parent is unavailable."
}
Assert-NoReparsePointsInPath $runParent
Assert-CurrentUserOnlyDirectoryAcl $runParent $currentSid "Run-parent"
$resolvedRunRoot = [IO.Path]::GetFullPath($runRoot)
$expectedRunRoot = [IO.Path]::GetFullPath(
    (Join-Path $tempRoot "proofpilot-it\$runId")
)
if ($resolvedRunRoot -ne $expectedRunRoot -or
    $resolvedRunRoot -eq $tempRoot -or
    [IO.Path]::GetFileName($resolvedRunRoot) -ne $runId) {
    throw "Refusing file cleanup outside this exact run directory."
}
if (Test-Path -LiteralPath $resolvedRunRoot -PathType Container) {
    if (-not [string]::Equals(
        (Resolve-Path -LiteralPath $resolvedRunRoot).Path,
        $resolvedRunRoot,
        [StringComparison]::OrdinalIgnoreCase
    )) {
        throw "Refusing cleanup through a reparse point."
    }
    Assert-NoReparsePointsInPath $resolvedRunRoot
    Assert-CurrentUserOnlyDirectoryAcl $resolvedRunRoot $currentSid "Run-directory"
    $runEntries = Get-ChildItem -LiteralPath $resolvedRunRoot -Force -Recurse -ErrorAction Stop
    if ($runEntries | Where-Object {
        ($_.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0
    }) {
        throw "Refusing cleanup: run directory contains a reparse point."
    }
    $secretPath = Join-Path $resolvedRunRoot "bootstrap-password"
    if (Test-Path -LiteralPath $secretPath) {
        $secretItem = Get-Item -LiteralPath $secretPath -Force -ErrorAction Stop
        if ($secretItem.PSIsContainer -or
            ($secretItem.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) {
            throw "Refusing cleanup: bootstrap-secret path is not a regular file."
        }
        if ([IO.Path]::GetDirectoryName(
            [IO.Path]::GetFullPath($secretPath)
        ) -ne $resolvedRunRoot) {
            throw "Refusing cleanup outside the exact bootstrap-secret path."
        }
        Assert-CurrentUserOnlySecretFileAcl $secretPath $currentSid
    }
    Remove-Item -LiteralPath $resolvedRunRoot -Recurse -Force
    if (Test-Path -LiteralPath $resolvedRunRoot) {
        throw "Exact run directory cleanup could not be confirmed."
    }
}
```

Do not use wildcard deletion, `docker system prune`, `docker volume prune`, `docker compose down -v`, `prisma migrate reset`, or `DROP DATABASE`. These commands address only the exact container/network and run-specific TEMP child. No volume is created or removed. Environment variables and the bootstrap secret file are cleared in the setup `finally` block. Temporary passwords must not remain in shell history, transcripts, manifests, or logs.

## 13. Secret limitations

Read-Host SecureString and a user-only ACL reduce exposure, but cannot protect against a local administrator, kernel-level debugging, host malware, process-memory inspection, or host-level monitoring. A bootstrap password file is preferable to `POSTGRES_PASSWORD=...`; mounting it read-only is preferable to environment variables. No Docker environment, shell transcript, run manifest, or command result may include a secret.

## 14. Owner approval checklist

1. In Docker Desktop, verify the approved local endpoint, then record the exact active context name and endpoint returned by read-only `docker context show` and `docker context inspect`. Reject remote, SSH, TCP, unknown, or mismatched endpoints; set the exact approved values in each lifecycle script. Approve read-only image metadata inspection and record the cached image's exact immutable ID. Separately approve the ephemeral `docker run --rm` version check if PostgreSQL 16 binary identity must be proven.
2. Select a fresh 32-character run ID and host port; verify exact container/network names do not already exist and the loopback host port is free. Do not use host port 5432.
3. Confirm the host-port-to-container-port mapping is `127.0.0.1:<selected-host-port>:5432`; approve only the internal network.
4. Approve the `proofpilot.it.run` labels and verify both the network's `Internal=true` state and the exact container attachment before connecting.
5. Confirm `%TEMP%` resolves to the current user's expected `%LOCALAPPDATA%\Temp`, reject reparse points, and verify the already-existing `proofpilot-it` parent has only the current user's approved ACL. Do not create or alter that parent. Create only the exact run-ID child, verify its path/ACL, and save the temporary config and identity script there.
6. Approve the role definitions and ensure the bootstrap superuser is not used as migration executor or runtime.
7. Enter bootstrap credentials via `Read-Host -AsSecureString`, verify ACLs, and mount the secret read-only. Delete the exact host file only after the initialization-complete log marker and final-server readiness both confirm initialization finished; unlinking does not prove secure erasure.
8. Run the host identity check with the expected migration role; independently confirm Docker maps container port 5432 to exactly `127.0.0.1:<approved-port>`, then verify database, role, and PostgreSQL's internal listener port.
9. Approve fresh migration execution. For legacy compatibility, stop after migration 9, create/validate only synthetic parent rows and legacy run, then apply migrations 10–13.
10. Run a preflight-failure case only in a separate fresh run ID and discard that exact environment afterward.
11. Review ordinary PostgreSQL results separately from Supabase Storage/Auth tests and deployment-host hard-limit tests; each requires its own approval and environment. Host hard-execution-limit verification remains an independent release gate and cannot be inferred from these local setup checks.
12. After reviewing results, clean only resources whose exact names, labels, run ID, internal status, and network membership match; then remove only that run's TEMP directory.
