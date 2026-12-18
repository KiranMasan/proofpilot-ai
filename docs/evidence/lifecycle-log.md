# Lifecycle log

## 2026-12-13 — Understand and Plan

- Inspected the starter repository, package configuration, environment example, and installed Next.js App Router docs.
- Confirmed the app was a default starter with no product persistence, auth, tests, CI, or configured services.
- Created problem brief, persona hypotheses, research notes, product requirements, architecture proposal, data model, implementation sequence, and root project guidance.
- No user interviews, market research, external validation, service configuration, or application tests were claimed.

## 2026-12-13 — Initial Build slice

- Added Prisma 7, PostgreSQL adapter, Supabase/OpenAI SDKs, Zod, Lucide, Vitest 3, and Playwright tooling.
- Added a PostgreSQL domain schema for workspace membership, tasks, criteria, submissions, evidence, verification runs/results, reviews, and audit events. Generated Prisma Client locally.
- Generated an initial SQL migration from the schema without applying it to any database.
- Replaced the starter landing screen with a responsive browser-local demo: dashboard counts derived from stored demo tasks; five sample tasks; task creation; acceptance criteria; evidence metadata entry and links; deterministic per-criterion assessment; explicit approve/change/reject review actions; search/filter; activity timeline; demo reset; integration status.
- Added tests for evidence mapping, no confidence claims, and required/optional criteria handling.
- Demo file input is metadata-only: selected file bytes are discarded. Data is local to a browser and is not private/shared. AI, PostgreSQL runtime, Supabase Storage, auth, and server APIs are not yet connected.

## 2026-12-13 — Task lifecycle slice

- Added draft saving, publishing with at least one criterion, task editing, ordered criteria editing, optional criteria notation, guarded evidence updates, explicit transition validation, and archive-with-history behavior.
- Added unit coverage for draft/publish, review transition, and terminal approved/rejected states.

## 2026-12-13 — Authenticated backend slice

- Added Supabase SSR login, registration, confirmation callback, logout, cookie refresh proxy, and request-time authenticated routes. Existing local demo remains opt-in with `DEMO_MODE=true`.
- Added Prisma server client, app user/workspace provisioning, membership-scoped task APIs, criteria revision handling, soft archive, bounded JSON and UUID validation, same-origin mutation checks, and audit event writes/history.
- Added signature-checked private Storage uploads for PNG/JPEG/WEBP/PDF/TXT/CSV, SHA-256 metadata, bounded TXT/CSV/PDF extraction, and versioned submission. Added additive migrations for task archive/extraction and app-table RLS/revokes. None have been applied.
- Added OpenAI Responses structured assessment, explicit user disclosure, evidence-reference validation, inconclusive fallbacks, and explicit human review with override reason for unresolved required criteria.
- Supabase/PostgreSQL/Storage/OpenAI configuration was unavailable. No live service connection, migration, provider call, deployment, or data migration was performed.

## Checks actually run

- Provider-strategy implementation (2026-12-13): removed the OpenAI npm dependency and added configurable Gemini, Groq, Ollama, and deterministic adapters. No provider credentials were used and adapter tests mock network calls.
- Added server-enforced hosted-provider consent before evidence downloads, private workspace-checked signed evidence downloads (60-second URL), provider/model/mode provenance, bounded retries/timeouts, and failed-run persistence without automatic switching.
- Added provider selection/adapter/output/quota/timeout/deterministic tests, private evidence workspace/status tests, and an output-contract test that rejects AI approval fields.
- Latest local checks: `npm test` passed (6 files / 23 tests); `npm run typecheck` passed; `npm run lint` passed; `npm run db:validate` passed; `npm run db:generate` passed; `npm run build` passed on Next.js 16.5.1.
- No real Gemini, Groq, or Ollama call was made. No Supabase credentials were available, no migration was applied, and no live private Storage or deployment smoke test was performed.
- Free-tier/provider terms were reviewed against official documentation on 2026-12-13; see [AI provider setup](../plan/ai-providers.md). Provider free access, quotas, and terms may change.

- `npm run typecheck`: passed.
- `npm test`: passed with Vitest 5.1.2, 2 test files / 6 tests. Initial sandboxed invocation failed because esbuild could not traverse the restricted parent path; rerunning with reviewed workspace access passed.
- `npm run db:generate`: passed with Prisma 7.10.1; generated client under ignored `app/generated/prisma`.
- `npm run db:validate`: passed after adding relations/constraints.
- Historical note: the initial migration had not been applied during that earlier work because PostgreSQL credentials were unavailable. This does not establish the current applied state of any target database.
- `npm run lint`: passed.
- `npm run build`: passed after removing network-fetched Google fonts and replacing render-time random/time reads that Next.js 16 Cache Components rejected during prerender.
- `npm run e2e` with installed Microsoft Edge: passed, 2 journeys covering draft/edit/publish and task create/publish, metadata upload/link, demo assessment, and explicit approval. Captured genuine dashboard and task detail screenshots. Initial runs hit dev HMR origin blocking and an outdated form selector; the documented `allowedDevOrigins` config and corrected selector resolved them.
- Full `npm audit`: passed with 0 vulnerabilities after updating the Prisma Effect dependency and moving from vulnerable Vitest 3 to Vitest 5.1.2 plus matching Node 22 types/Vite.
- Local milestones committed: `35fca2c feat: add ProofPilot local verification demo` and `feat: add task draft and review lifecycle` (current HEAD).
- CI has been authored but not run on GitHub. No database integration tests, auth tests, storage tests, OpenAI adapter tests, deployment, or production security review have been completed.
- In this backend turn, `npm test` passed (4 files / 11 tests), `npm run db:validate`, `npm run db:generate`, `npm run typecheck`, `npm run lint`, and `npm run build` passed. Both existing Playwright cases reported passing after installing the missing local Chromium runtime, but the runner remained open after the case results and was interrupted before it emitted its final summary/exit code. Auth provider, database authorization, Storage policy, and OpenAI integrations still lack live tests.

## Remaining lifecycle work

- Add isolated PostgreSQL/Supabase integration tests, operation-wide rate limiting/idempotency, and error-recovery tests.
- Complete reviewer-role policies, upload cleanup and retention controls, and a deeper security review. Signed-download code exists but is not verified against live Storage RLS.
- Run GitHub Actions remotely after pushing to the owner's public repository.
- Obtain owner configuration for PostgreSQL, Supabase, authentication, and deployment before connecting real services. Hosted AI credentials are optional; deterministic mode requires none.
- Apply and verify the initial migration only after a non-production database is configured.
