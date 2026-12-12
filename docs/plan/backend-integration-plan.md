# Phase 2 backend integration gap analysis

**Reviewed:** 2026-12-13  
**Scope:** Existing repository inspection before backend changes.  
**Supplied direction:** Supabase Auth, P0 first. This is treated as the selected direction.

## Repository facts

- The only route is `app/page.tsx`, a client component. It seeds sample tasks and uses `localStorage` as its sole task, criterion, evidence-metadata, assessment, review, and activity store.
- File selection is client-side metadata only. File bytes are intentionally discarded; no upload, retrieval, extraction, or deletion occurs.
- `src/domain/verification.ts` is a deterministic demo rule that checks links between evidence metadata and criteria. It does not inspect files or call a model. `src/domain/task-lifecycle.ts` contains a small transition policy.
- Prisma 7 is installed. `prisma/schema.prisma` contains workspace/user, task/criterion, submission/evidence, verification/result, review, and audit models. The generated SQL creates these tables and foreign keys; it has no Supabase Auth synchronization, Row Level Security, ownership policies, storage policies, or app API implementation.
- The only migration is an initial create-schema migration. It has not been applied. It is non-destructive SQL in isolation, but applying it to a database with overlapping tables could fail; do not apply until the target database is confirmed empty or reconciled.
- Prisma Client generation and schema validation work without a real database. The local `.env` `DATABASE_URL` was classified as an example/local placeholder; no live database connection is available. Secret values were not displayed.
- `.env.example` lacks Supabase Auth's public anon/publishable key and app origin guidance for redirect URLs. Supabase URL, service role key, OpenAI key, and real database connection are not configured in the inspected example/local files.
- `next.config.ts` enables Cache Components and partial prefetching. Current UI pages are client-rendered and have no session boundary.
- Vitest currently has six domain tests. Playwright has two local demo journeys. There are no API, PostgreSQL integration, auth, storage, extraction, or OpenAI adapter tests.
- `.github/workflows/ci.yml` runs deterministic local checks with a placeholder database URL and browser install. It has not run on GitHub.

## Compatibility and data risks

1. **Demo data is browser-bound.** There is no safe automatic server import because records have synthetic IDs, synthetic actors, no authenticated owner, and local evidence records do not contain file bytes. Keep demo mode intact and offer only a reviewed explicit export/import route if later requested.
2. **Auth IDs must map deliberately.** Supabase Auth user IDs are UUIDs and can be mapped to `User.id`; create/update the application `User` and initial workspace/member in a trusted server flow. Do not trust email alone as identity.
3. **Database connection is not real.** The local URL is a placeholder. Do not run `migrate deploy`, seed, or connect production code until the owner provides a Supabase project and direct/pooler URLs.
4. **RLS and Prisma credentials need a clear boundary.** A privileged database role can bypass RLS. Every Prisma query must therefore include ownership/workspace authorization in server services. Add RLS as defense-in-depth and document which role the connection string uses; never expose service-role or database credentials to clients.
5. **Schema follow-up is required before launch.** Review cross-record integrity for result/criterion/evidence references, workspace scoping, submission criteria revision, reviewer/run consistency, and allowed lifecycle transitions. Add constraints or enforce with transaction-backed services. Avoid replacing the initial migration after any database has applied it; use additive migrations.
6. **Storage and database are separate systems.** Upload intents need pending state and compensation for failed metadata writes, expired uploads, retries, deletion, and orphan cleanup. Objects must be private and keys server-generated.
7. **Evidence processing is untrusted.** MIME headers/extensions are not authoritative. Check signatures and bounded byte counts; parse PDF/text/CSV safely; do not execute files; treat extracted text as prompt injection. Configure time and memory limits.
8. **OpenAI is a new data processor.** Do not send evidence until retention, sensitive-data policy, model selection, cost bounds, and user disclosure are decided. Validate model results and evidence IDs server-side. Provider failure remains inconclusive; reviewer decision stays explicit.
9. **No destructive migration or production deployment is authorized by the currently available configuration.** The user explicitly says never reset data without approval. Connection and table inspection must precede migration application.

## Proposed sequence

1. Add server-only environment validation, Prisma client factory, and Supabase SSR Auth client/proxy; add login/register/logout and protected server routes. Keep `/` deterministic local demo when `DEMO_MODE=true`; never silently fall back to browser-local data in production.
2. Add application user/workspace provisioning, authorization helpers, RLS SQL/policies, and integration tests. Ensure unauthorized requests return safe 401/404 responses.
3. Implement Prisma task/criteria/review/audit services and version-safe API contracts. Add a persistent authenticated UI path while retaining the current demo path.
4. Add private Supabase Storage upload/download/delete endpoints with server file validation, transaction/compensation behavior, ownership checks, and metadata records.
5. Add bounded extraction adapters and tests for PNG/JPEG/WEBP, PDF, TXT, and CSV. Keep unsupported/corrupt outcomes explicit.
6. Add OpenAI structured output adapter, evidence-grounding validation, deterministic demo adapter, provider failure tests, and rate/cost controls.
7. Run migration only after a configured non-production database is confirmed empty/reconciled. Then add integration tests against isolated Supabase/PostgreSQL and validate remote CI.
8. Complete security review, deployment runbook, Vercel configuration and smoke testing only after external accounts and settings are supplied.

## Owner-provided configuration needed for live verification

- Supabase project URL and public anon/publishable key.
- Supabase direct and pooled PostgreSQL URLs (plus intended migration role).
- Supabase service role key for server-only storage/admin operations if required; never expose it client-side.
- OpenAI API key/model and approval of sending evidence to the provider.
- Vercel project and public GitHub repository access for ship/automation stages.

Credentials were not present as usable values in the inspected local/example configuration. Code can be built and tested with fakes, but live auth, database, storage, OpenAI, and deployment claims must wait for these settings.
