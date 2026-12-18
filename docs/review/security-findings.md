# Security findings: pre-Supabase connection

## Security design follow-up (2026-12-17)

The original findings below are historical descriptions of the initial audit baseline, not necessarily their current status. The status statements in this follow-up are authoritative and supersede the original descriptions. This document distinguishes source-level remediation from live validation.

**H-1 — Source design addressed; live validation pending.** Approach C is documented in [database-security-design.md](database-security-design.md): Prisma-only application table access through a non-owner `proofpilot_runtime` role, no `BYPASSRLS`, and active-membership RLS bound to a transaction-local verified user ID. The `20261213030000_workspace_scoped_runtime` migration includes role, ownership, privilege, RLS, function and policy preflights. The target's applied migration state is unknown. The runtime custom GUC is forgeable by anyone holding the database credential, so the application server remains trusted.

## Release-readiness source update

The original M-4 migration remains unchanged. Forward migrations add database-time upload leases for PENDING evidence and execution leases for RUNNING verification records. Upload/reconciliation and verification finalization require the exact unexpired lease token; stale work cannot overwrite a replacement owner. Same-key/same-hash verification retries return 202 while active and can atomically reclaim expired runs. New VerificationRun inserts require `requestedByUserId` to match the transaction-local authenticated identity; nullable legacy rows are preserved. Reconciliation counts only committed terminal/recovery transitions and records aligned failure details.

Uploads and later reconciliation/verification now use bounded Sharp image decoding and PDF.js page-structure parsing in addition to signature/MIME, byte-size, and SHA-256 checks. Storage Blob sizes are checked before copying into `Uint8Array`. Sharp is an explicit dependency. These are source-level controls; migration execution, PostgreSQL concurrency/RLS behavior, bucket size policy, and real Storage behavior remain unverified. The upload-slot lease is still 120 seconds against a declared 30-second route maximum and is not renewed; the deployed platform must enforce a hard execution cap or this global-limit guarantee does not hold for requests that outlive the lease.

**Storage hardening — Source policy design prepared; live validation pending.** The Storage SQL removes general authenticated INSERT/UPDATE/DELETE policies and defines no Storage DELETE policy. INSERT is restricted to a server-created `PENDING` Evidence row, its random path, the uploader, active membership, an eligible task, and the exact non-null current upload lease token before DB-time expiry. Normal reads require the matching row to be `STORED` and an active workspace member; reconciliation reads are limited to the uploader's own `PENDING` object. The script validates the private bucket's expected size and MIME settings, uses a fixed SECURITY DEFINER search path, and is transaction-wrapped. The target policy and bucket state have not been inspected. Product access is intentionally workspace-wide, including same-workspace evidence reads.

**M-1 — Source policy design addressed; live Storage validation pending.** Direct arbitrary uploads are restricted by the prepared Storage policy design. The bucket size and MIME constraints and the relationship to a server-created pending Evidence record still require validation in an isolated Supabase project.

**M-2 — Source policy design addressed; live Storage validation pending.** The prepared policy script removes Storage DELETE access. Actual effective privileges and policies have not been checked against a live Storage installation.

**M-3 — Source policy design addressed; live bucket validation pending.** The prepared script checks the expected private bucket configuration and fails closed on mismatches. The actual bucket and environment configuration have not been verified against Supabase.

**M-4 — Source remediation implemented; live/hosting validation pending.** Upload requests now reject non-multipart content before slot acquisition and read multipart data through a bounded streaming reader before parsing. File and aggregate limits are checked before download during verification. The hosting platform's request/runtime limits and actual Storage bucket limits remain unverified; malware scanning is not implemented.

**M-5 — Source remediation implemented; live concurrency validation pending.** Task-row locks protect verification start/completion and human review; review logic checks the terminal latest run, and a pending migration adds a unique review-per-run constraint. Concurrent database behavior has not been tested against PostgreSQL.

**M-6 — Source database design addressed; live validation pending.** Pending database triggers validate cross-task, submission, run, evidence, result, review and audit relationships. The migration has not been applied or tested against a live database.

**M-7 — Source race mitigation implemented; integration/concurrency coverage remains pending.** Workspace provisioning uses a transaction and locks the authenticated User row. This is a source-level mitigation, not proof of correct concurrent behavior in a live database.

**M-8 — Partially addressed; production connection validation pending.** The runtime pool is conservatively limited per process and documented for deployment. TLS enforcement, aggregate serverless connection capacity, and compatibility with the selected Supabase pooler have not been verified.

**M-9 — Source database design addressed; live RLS validation pending.** The workspace-scoped runtime migration enables and defines workspace-membership RLS policies for application tables. The target's applied migration state is unknown. Cross-workspace isolation, disabled-member denial, and effective runtime-role privileges must be verified against an isolated PostgreSQL/Supabase environment.

**M-12 — Source idempotency and stale-run recovery implemented; live database validation pending.** Verification requires an idempotency key and stores a requester/input fingerprint with the run. Identical completed retries replay the prior response; active retries return 202; an expired RUNNING run is recoverable under a database-time lease and stale completion is token-fenced. Key reuse for materially different input conflicts. The target's applied migration state is unknown.

**M-10 — Partially addressed in source; live validation pending.** A PostgreSQL-backed limiter serializes new verification-run starts per requester and caps them at ten per rolling hour. Existing same-key replay, mismatch, and active-run paths are handled before the limiter. This does not limit uploads, authentication attempts, or other operations. The target database's applied migration/index state is unknown, and live concurrency behavior is unverified.

**Still open:** M-11 audit history is not a tamper-resistant ledger. Authenticated on-demand reconciliation is implemented for the uploader's own pending evidence, but unattended cross-user reconciliation and live Storage recovery behavior remain unimplemented/unverified.

**L-1 — Source remediation implemented; browser-level validation pending.** The logout route now checks the trusted origin before calling Supabase sign-out and rejects untrusted requests with HTTP 403. Regression tests cover untrusted origin, successful same-origin sign-out and missing origin/fetch metadata. A real browser-level form test remains outstanding.

**L-2 remains open:** Supabase cookie/session defaults and live bucket configuration have not been independently verified.

Stale PENDING/FAILED upload reconciliation is bounded and available on-demand to the uploader, but unattended recovery and live behavior remain pre-production gaps. Live Supabase authentication, database grants, RLS, Storage policies, concurrency behavior and deployment remain unverified.

Static review dated 2026-12-13, updated with source and test validation through 2026-12-16. Severity rates the code/configuration risk before live setup; it does not claim an exploit or live configuration was observed. **No Critical finding was established from repository inspection alone.**

## High

### H-1 — Runtime Postgres role and RLS contract is not defined

**Files:** `prisma/migrations/20261213020000_lock_down_public_tables/migration.sql`, `lib/db/config.ts`, `lib/db/client.ts`, `prisma7.config.ts`, `.env.example`, `README.md`.  
The migration enables RLS and revokes Data API roles but creates no row policies. The app accesses tables via a direct Prisma PostgreSQL connection and relies on each API query for workspace authorization. If the runtime URL uses Supabase's default administrative `postgres` role, RLS is bypassed and the migration provides no database-level tenant isolation. If it uses a non-bypass role, current RLS-without-policies will deny all table access. The runtime/migration role distinction is not operationally specified.  
**Recommendation:** choose and document the role model before connecting: either build/test a least-privilege runtime role and transaction-scoped tenant RLS, or explicitly treat the server API as the trusted authorization boundary and audit every query while keeping the credential server-only. Separate migration credentials from runtime credentials where feasible. Test role grants and cross-workspace requests against a real isolated project.

## Medium

### M-1 — Direct Storage uploads bypass the app's file validation and size caps

**Files:** `docs/plan/supabase-storage-policies.sql`, `app/api/tasks/[taskId]/evidence/route.ts`, `.env.example`.  
The app route validates signatures, MIME type, and a 4 MiB default. The Storage INSERT policy also allows any authenticated workspace member to call Storage directly for any object path whose third segment is their Auth UUID, without validating a task association, MIME type, or app-level size. A user can bypass the route and consume workspace/project storage outside the product limits. Bucket-level MIME/file-size restrictions are not specified.  
**Recommendation:** set bucket-level size and MIME limits to the app allowlist; scope path to a valid workspace/task relationship, or remove direct client INSERT and ensure Storage authorization permits only the intended server-mediated flow. Add direct Storage API negative tests.

### M-2 — Storage DELETE policy does not require active workspace membership

**File:** `docs/plan/supabase-storage-policies.sql`.  
DELETE checks the third path segment against `auth.uid()` but not active membership. A user removed from a workspace can still delete objects they uploaded if they retain a valid session. This can break evidence history.  
**Recommendation:** require the same active workspace-membership predicate for DELETE, and consider whether deletion should be disallowed entirely to preserve audit/evidence history.

### M-3 — Bucket configuration and policy bucket ID can diverge

**Files:** `docs/plan/supabase-storage-policies.sql`, `.env.example`, `app/api/tasks/[taskId]/evidence/route.ts`, `app/api/evidence/[evidenceId]/signed-url/route.ts`.  
The app reads `SUPABASE_STORAGE_BUCKET`, while all three Storage policies hard-code `proofpilot-evidence`. Configuring a different bucket silently leaves the app without matching policy coverage. The SQL uses non-idempotent `CREATE POLICY` statements, so partial/manual reapplication fails.  
**Recommendation:** standardize the bucket ID as a checked deployment value and keep policy creation in one versioned, reviewed SQL migration with safe existence/reconciliation handling. Never rerun blindly.

### M-4 — Evidence upload buffers multipart bodies before fully enforcing its limit

**Files:** `app/api/tasks/[taskId]/evidence/route.ts`, `lib/evidence/files.ts`.  
The route checks `Content-Length` if present, then calls `request.formData()` and reads the candidate into memory before checking its file size. Requests without a truthful length can allocate more memory than the 4 MiB file cap before rejection. A size/signature check does happen before Storage upload. PDF extraction is bounded by file size, 50 pages, and output characters, but has no malware scanner.  
**Recommendation:** enforce request-body limits at the hosting/proxy boundary or stream multipart with a hard byte cap before buffering. Set bucket limits too. Add oversized/chunked request and malformed-PDF tests; keep malware scanning as a documented pre-production decision.

### M-5 — Review can race an in-progress verification retry

**File:** `app/api/tasks/[taskId]/review/route.ts`.  
Review lookup requires that the submission has *some* completed or failed run, then includes the latest run without requiring that latest run itself be terminal. During a retry, an older failed run can satisfy the `some` filter while the latest run is `RUNNING`; an authorized member can then review/approve against empty or incomplete latest results if they provide the override reason. Concurrent reviews can also both observe `UNDER_VERIFICATION` and create duplicate records.  
**Recommendation:** require the selected latest run to be `COMPLETED` or explicitly allow `FAILED` only with an override; reject `QUEUED`/`RUNNING`. Serialize review against task state (conditional update/locking) and add a uniqueness or transaction invariant for one decision per run. Test retry/review races.

### M-6 — Database constraints do not bind child evidence/results/reviews to one task/submission

**Files:** `prisma/schema.prisma`, `prisma/migrations/20261213000000_initial/migration.sql`, `app/api/submissions/[submissionId]/verify/route.ts`, `app/api/tasks/[taskId]/review/route.ts`.  
Foreign keys ensure referenced rows exist, but do not enforce same-submission/same-task relationships for result/evidence references and review task/submission/run. The standard API path performs checks, but inconsistent rows remain possible through a privileged connection, future code, or manual operations.  
**Recommendation:** add composite database constraints where practical or central transaction assertions, and test deliberately mismatched IDs.

### M-7 — Workspace creation and auth state have no integration/concurrency coverage

**Files:** `lib/db/workspace.ts`, `lib/auth/workspace-access.ts`, `app/auth/shared/auth-form.tsx`.  
The first authenticated workspace is lazily created/upserted on API access. There is no auth-to-database integration test or uniqueness rule for one primary workspace per user; concurrent first requests could create multiple workspaces. Email confirmation configuration is manual.  
**Recommendation:** make provisioning concurrency-safe (for example, a unique primary-workspace association or carefully serialized transaction) and test confirmed signup followed by simultaneous first requests.

### M-8 — Database pool/SSL settings are not explicit for serverless deployment

**Files:** `lib/db/client.ts`, `lib/db/config.ts`, `.env.example`, `prisma7.config.ts`.  
`PrismaPg` is constructed with only a connection string. Runtime pool size, SSL requirement, transaction-pooler compatibility, and separate migration connection behavior are not specified in code/docs. Serverless instances multiply per-process connections.  
**Recommendation:** use the dashboard-provided shared pooler suited to Vercel, set conservative application pool limits and SSL behavior in the `pg` adapter, use a migration-compatible connection for Prisma CLI, and verify connection counts in a controlled project before load.

### M-9 — Application tables are not protected by workspace RLS policies

**File:** `prisma/migrations/20261213020000_lock_down_public_tables/migration.sql`.  
The migration intentionally denies Data API roles rather than providing workspace policies. This is safe only if browser clients never query application tables through Supabase Data API and server Prisma remains the exclusive access path. It is not a workspace policy implementation.  
**Recommendation:** document this boundary in setup instructions and verify anon/authenticated Data API requests are denied. If direct client access is later added, design policies and grants before enabling it.

### M-10 — Authenticated callers need bounded verification-start rate limiting

**Files:** `app/api/submissions/[submissionId]/verify/route.ts`, `app/api/tasks/[taskId]/evidence/route.ts`, `app/auth/shared/auth-form.tsx`.  
This was the finding at the original audit baseline. The current source adds a PostgreSQL-backed limit of ten new verification runs per authenticated requester per rolling hour, with HTTP 429 and a retry interval. It does not rate-limit auth attempts, uploads, or other operations. The migration and live PostgreSQL behavior have not been verified against a target environment.
**Remaining recommendation:** integration-test concurrent requests against PostgreSQL and assess separate limits for uploads/authentication before production; do not rely on per-process memory in serverless. Keep deterministic mode available.

### M-11 — Audit history is append-only by convention, not a tamper-resistant ledger

**Files:** `prisma/schema.prisma` (`AuditEvent`), `prisma/migrations/20261213020000_lock_down_public_tables/migration.sql`, `lib/db/workspace.ts`.  
Normal routes create audit rows in transactions and expose read-only history, but no database trigger/role restriction prevents a privileged app credential from modifying/deleting events. Initial user/workspace provisioning also creates no audit event.  
**Recommendation:** describe history as application audit logging, not immutable proof. For stronger integrity, restrict update/delete grants and record workspace provisioning; test event completeness for every mutation.

## Low

### L-1 — Logout has no trusted-origin check

**File:** `app/auth/logout/route.ts`.  
Logout is a POST and only signs out; a cross-site forced logout is nuisance-level CSRF. Other mutating API routes check trusted origin.  
**Recommendation:** apply the same origin validation and test it for consistency.

### L-2 — Supabase bucket/session defaults are not explicitly verified

**Files:** `lib/supabase/server.ts`, `lib/supabase/browser.ts`, `proxy.ts`, `app/auth/callback/route.ts`.  
The code follows the SSR cookie adapter pattern and refreshes claims in the Next.js 16 Proxy. Cookie attributes are delegated to the installed Supabase SSR library; live `Secure`, `SameSite`, redirect allowlist, token refresh, and logout behavior are unverified.  
**Recommendation:** test in HTTPS preview with confirmed Supabase redirect URLs and inspect cookie flags without logging cookie values. Keep using `getUser()` for server identity checks; do not authorize based only on decoded client data.

## Configuration hygiene

`/.env*` is ignored and `.env.example` is explicitly unignored. The public Supabase URL/anon key are `NEXT_PUBLIC_` variables; these are expected public credentials and must only be used with correct policies. Database credentials and Gemini/Groq keys are server-side names without `NEXT_PUBLIC_`. No service-role variable is present in `.env.example` or runtime client code. Do not add it to the browser configuration. Do not inspect/print `.env.local` during review or CI.
