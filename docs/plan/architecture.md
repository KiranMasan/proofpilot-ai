# ProofPilot AI architecture

## Database security update (prepared, not live-verified)

Application-table access remains Prisma/PostgreSQL only. Each authenticated route calls Supabase `getUser()`, then executes its Prisma work through `withAuthenticatedDatabase(user.id, callback)`. The helper validates the UUID and sets `app.user_id` with transaction-local `set_config(..., true)` inside a Prisma interactive transaction. Every application query must remain in that transaction; do not use the global Prisma client directly in request code. The additive migration configures workspace RLS for a dedicated `proofpilot_runtime` login role. That role must be non-owner, non-inheriting, `NOBYPASSRLS`, have no role memberships, and receive only the reviewed table grants. It is provisioned by the project owner, not by application migration SQL.

The app-user GUC is a server assertion, not a verified JWT claim inside PostgreSQL. A stolen runtime database credential can set another user ID. This model is compatible with the current Prisma 7 `@prisma/adapter-pg` path and Vercel serverless transaction pooling only when all query work stays inside one transaction; verify that against the actual Supavisor URL and pool configuration before launch. Do not configure app runtime with the unrestricted `postgres` role.

Verification start/completion, review decisions, and evidence persistence serialize against the Task row. A review requires the latest run to be terminal; a unique review-per-run index and trigger checks protect key cross-record relationships. The migration is additive. Storage SQL asserts a private bucket named `proofpilot-evidence`, exact 4 MiB and MIME configuration, and path/task/active-membership authorization. Whether these migrations or policies have been applied to any target environment is unknown; see [database security design](../review/database-security-design.md) and [connection readiness](../review/supabase-connection-readiness.md).

Evidence uploads reserve a database-time upload lease before Storage work; reconciliation excludes active uploads and recovers expired leases with token-fenced finalization. Verification runs use a separate database-time execution lease and exact-token completion fence so same-key retries can recover abandoned RUNNING records without creating duplicate runs. New verification inserts are requester-bound by RLS; existing nullable legacy identity fields are preserved. A forward migration adds an index for the database-backed verification-start limit. The target applied state is unknown; all require isolated PostgreSQL concurrency/RLS tests.

## Current implementation status (2026-12-13)

The repository contains a browser-local deterministic demo and an authenticated backend slice. The backend code includes Supabase SSR Auth, Prisma/PostgreSQL access, workspace-scoped task APIs, private Supabase Storage upload/download paths, bounded TXT/CSV/PDF extraction, provider-independent criterion verification, explicit human review, and audit history. Configuration and local mocked tests exist; no Supabase, PostgreSQL, Gemini, Groq, Ollama, or deployment connection has been confirmed. No migration has been applied.

## System shape

```text
Browser
  -> Next.js App Router (pages and authenticated Route Handlers)
     -> Supabase SSR Auth (user session)
     -> application/domain policies (ownership, lifecycle, evidence grounding)
     -> Prisma -> PostgreSQL
     -> Supabase Storage (private bucket, short-lived signed downloads)
     -> provider interface -> Gemini / Groq / Ollama / deterministic demo
```

The browser never receives AI provider keys or a privileged database credential. AI calls are server-side. `AI_PROVIDER` explicitly selects one configured provider; the app never switches provider silently. The default is deterministic demo mode, which makes no claim of semantic AI analysis. Every run records provider, configurable model, mode, and status. Human review remains a separate explicit action.

## Boundaries and conventions

- `app/`: Next.js pages, UI and Route Handlers.
- `lib/auth`, `lib/db`, `lib/supabase`, `lib/verification`: server authentication, Prisma access, Storage and persistence contracts.
- `src/domain`: lifecycle/evidence policies and testable domain rules.
- `src/lib/ai`: provider-neutral interface, configuration, output validation and adapters.
- `prisma/`: schema and additive migrations; review before applying to any database.
- `docs/`: requirements, decisions, setup and lifecycle evidence.

Route handlers authenticate and authorize each request, validate inputs with Zod, scope queries to the authenticated workspace, and return safe errors. Storage buckets stay private. Evidence downloads use a 60-second signed URL after the application verifies workspace membership. Storage RLS remains required. Upload metadata, byte limits, signatures, and content extraction are validated server-side.

## Verification flow

1. An authenticated workspace member invokes verification for a submitted version.
2. Server checks task/submission ownership, lifecycle, criteria revision, and stored evidence.
3. Hosted Gemini/Groq use requires an explicit disclosure confirmation in the UI. Remote Ollama is also treated as hosted. Local Ollama and deterministic mode do not send evidence to a third-party hosted provider.
4. The server downloads authorized evidence, bounds content and request size, then calls only the configured adapter. Providers have bounded timeout/retry behavior; errors are classified without logging content or secrets.
5. Zod validates the output. The server rejects unknown criteria and evidence references and requires text excerpts to match extracted text. Invalid or ungrounded findings become inconclusive.
6. A persisted run records provider/model/mode and per-criterion outcomes. Quota/outage failures remain visible and retryable; no automatic switch happens. Deterministic mode is an explicit configuration choice.
7. The reviewer inspects the evidence and explicitly approves or requests changes. AI never approves.

See [AI provider setup](ai-providers.md) for provider behavior, costs/limits, privacy and configuration.

## API routes currently implemented

`GET/POST /api/tasks`, `GET/PATCH/DELETE /api/tasks/:taskId`, `GET /api/tasks/:taskId/activity`, `POST /api/tasks/:taskId/evidence`, `POST /api/tasks/:taskId/submit`, `POST /api/tasks/:taskId/review`, `POST /api/submissions/:submissionId/verify`, `GET /api/ai/provider`, and `GET /api/evidence/:evidenceId/signed-url`.

The broader product may later add invitations, roles, durable jobs, generalized request IDs, upload/authentication/operation-wide rate limiting, retention/deletion workflows, and richer integration testing. A PostgreSQL-backed verification start limit is implemented at ten new runs per requester per rolling hour; it does not rate-limit retries or other operations. The current verification request is synchronous and bounded by the hosting runtime; large or slow jobs will need a durable queue before production scale.

## Deployment and operations

- Local development may use deterministic mode without credentials, or local Ollama.
- Supabase Free provides optional PostgreSQL, Auth, and private Storage subject to changing quotas and inactivity limits. Credentials/project creation and migration application are manual.
- Vercel Hobby is only appropriate for a personal, noncommercial challenge demo when its current terms permit the use.
- CI should use deterministic fixtures and mocked provider/Storage responses; tests must not consume real AI quota.
- Before real evidence is used, configure a private bucket, review policies, test user/workspace isolation, and give users meaningful notice and consent for hosted-provider transfer.
- Logs may include run IDs, provider/model IDs, durations, and safe error codes. Never log evidence, prompts, signed URLs, or secrets.

Current service limitations and official references are maintained in [provider setup](ai-providers.md). Database integration, live provider calls, remote CI and deployment remain unverified.
