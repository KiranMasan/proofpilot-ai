# Security findings: pre-Supabase connection

Static review dated 2026-12-13. Severity rates the code/configuration risk before live setup; it does not claim an exploit or live configuration was observed. **No Critical finding was established from repository inspection alone.** High/Medium items below are readiness blockers or should be explicitly accepted before real evidence is stored.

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

### M-10 — Authenticated callers have no app-level verification rate limit

**Files:** `app/api/submissions/[submissionId]/verify/route.ts`, `app/api/tasks/[taskId]/evidence/route.ts`, `app/auth/shared/auth-form.tsx`.  
Provider adapters retry bounded transient failures, but there is no workspace/user abuse limiter for auth attempts, uploads, or verification. A valid member can repeatedly consume hosted quota or storage.  
**Recommendation:** before enabling hosted providers, add a durable/shared limiter or provider usage guard and clear 429 behavior; do not depend on per-process memory in serverless. Keep deterministic mode available.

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
