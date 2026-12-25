# ProofPilot AI

**Don't just claim work is done. Prove it.**

ProofPilot records task criteria, submitted evidence, criterion-level AI-assisted findings, explicit human decisions, and an activity history.

## Current state

The repository now has two paths:

- **Deterministic demo:** the browser-local demo is enabled with `DEMO_MODE=true`. It works without external services, does not inspect file bytes, and is labelled as demo output.
- **Authenticated workspace:** Supabase SSR Auth, Prisma-backed workspace/task APIs, private Storage upload/download orchestration, bounded TXT/CSV/PDF extraction, provider-independent verification (Gemini, Groq, Ollama, deterministic), explicit human review, and task activity endpoints are implemented in code.

The authenticated path has **not** been connected to live services. No usable Supabase, PostgreSQL, Storage, Gemini, Groq, or Ollama configuration was available. Prisma migrations have not been applied. No external service, GitHub workflow, production deployment, or live multi-user access has been verified. Do not use real user data until the remaining setup and review items below are complete.

## Local demo

Requirements: Node.js 22 and npm.

```powershell
npm ci
npm run dev
```

Set `DEMO_MODE=true` in `.env.local` for the browser-local demo. Visit <http://localhost:3000>.

## Authenticated setup

1. Copy `.env.example` to `.env.local` and configure the public Supabase URL and anon key, PostgreSQL pooled `DATABASE_URL`, and private Storage bucket name. The Prisma CLI migration URL is intentionally limited to `localhost:5432/proofpilot_test` through `PROOFPILOT_LOCAL_MIGRATION_URL`; this repository does not currently permit remote migrations. Choose one AI mode in [AI provider setup](docs/plan/ai-providers.md); deterministic mode needs no AI credential.
2. Configure Supabase Auth confirmation redirect URLs for `/auth/callback`.
3. Review the SQL migrations under `prisma/migrations`. They have not been applied. The configured Prisma CLI migration target is local-only; production migration execution needs a separately reviewed owner-controlled process.
4. Create a **private** Storage bucket with the documented size/type limits and apply [the Storage policies](docs/plan/supabase-storage-policies.sql) only after the application schema exists.
5. Set `DEMO_MODE=false` to select authenticated mode. Without valid Auth or database configuration, the app shows a setup error; it does not silently use local demo data.
6. For Gemini, Groq, or remote Ollama, use the explicit hosted-provider disclosure before starting an assessment. Evidence and criteria are sent to the configured host only when a signed-in user invokes verification. When the provider is unavailable or quota-limited, evidence and history are preserved and the run remains inconclusive/failed; there is no silent provider switch. Deterministic mode is explicitly labeled and does not claim semantic AI analysis.

The app uses Supabase's public anon key with the user's session for Storage operations. No service-role key is used. PostgreSQL credentials and Gemini/Groq keys must remain server-only. Prisma authorization is enforced in server queries; the runtime database connection must use the documented server-only role. The migration enables RLS and revokes public Data API access on application tables as defense in depth.

## Implemented workflow and limits

- Create tasks with up to 30 criteria, update criterion revisions through the API, upload one file per request, submit a version, and soft-archive tasks.
- Accepted upload types: PNG, JPEG, WEBP, PDF, TXT, and CSV. Default file limit is 4 MiB, maximum ten evidence objects per submission, and verification rejects submissions larger than 8 MiB total. PDF extraction is limited to 50 pages and 100,000 extracted characters. These are current engineering defaults, not owner-approved service-level targets.
- Text excerpts must match extracted evidence. Image findings link to the submitted image and a model-described visual location. No OCR service is included. Unavailable extraction, malformed AI output, unknown evidence IDs, missing citations, and uncertain findings remain inconclusive.
- AI results never approve tasks. A reviewer decision is explicit; approval of unresolved required criteria requires an override reason.
- Audit events are persisted and shown in the authenticated task history. The local demo history is browser-local and is not a tamper-proof log.
- Evidence upload concurrency is limited to three PostgreSQL-backed global slots in source. The Vercel execution limit, database behavior, and effective grants still require external verification. Pending evidence reconciliation is authenticated and limited to the uploader; unattended reconciliation needs a separately approved worker identity.
- Workspace invitations, assignees, role administration, dedicated reviewer permissions, deletion/retention workflows, cross-workspace service integration testing, operation-wide rate limiting, malware scanning, and durable background jobs remain incomplete. Signed downloads are short-lived and workspace checked, but live Storage/RLS access has not been tested.

See [AI provider setup and limits](docs/plan/ai-providers.md) for free-tier caveats, privacy choices, setup, and official provider references. Free tiers and service terms change; re-check before a public demo. Vercel Hobby is only for eligible personal/noncommercial use.

## Checks

```powershell
npm run db:validate
npm run db:generate
npm run typecheck
npm run lint
npm test
npm run build
npm run e2e
```

The Prisma client in `app/generated/prisma` is git-ignored. `npm run build` generates it before building, so a fresh checkout or hosted build needs no separate step. Run `npm run db:generate` yourself before `typecheck`, `test`, or `dev`; generation does not connect to a database.

Database integration checks require a disposable PostgreSQL/Supabase project. Never run migration reset commands against data you need to preserve.

## Documentation

- [Architecture](docs/architecture.md), [security](docs/security.md), and [database](docs/database.md)
- [Evidence integrity](docs/evidence-integrity.md), [upload concurrency](docs/upload-concurrency.md), and [reconciliation](docs/reconciliation.md)
- [Deployment](docs/deployment.md), [manual setup checklist](docs/manual-setup-checklist.md), and [testing](docs/testing.md)
- [Backend gap analysis](docs/plan/backend-integration-plan.md)
- [Understand documents](docs/understand/)
- [Product requirements](docs/plan/product-requirements.md), [architecture](docs/plan/architecture.md), [data model](docs/plan/data-model.md), and [implementation plan](docs/plan/implementation-plan.md)
- [Lifecycle evidence](docs/evidence/README.md)
