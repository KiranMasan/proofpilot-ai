# ProofPilot AI

**Don't just claim work is done. Prove it.**

ProofPilot AI structures task acceptance criteria, evidence, verification findings, human review, and activity history into one workflow.

## Current release state

This repository contains a browser-local deterministic demo. It includes a dashboard, sample tasks, task creation and editing, draft/publish workflow, ordered required/optional criteria, evidence metadata entry and links, criterion-level evidence-link checks, explicit review actions, archive-with-history behavior, filtering, an activity timeline, and resettable sample data.

The current UI does **not** upload or persist file contents, call OpenAI, connect to PostgreSQL, or authenticate users. Browser local storage is not private or shared. Do not use the demo with confidential files or expose it as a production multi-user app. The Prisma schema and initial SQL migration are scaffolding; the migration has not been applied. Server-side adapters, private uploads, authentication, and provider verification remain future implementation work.

## Requirements

- Node.js 20.19+ (Node 22 is also supported by this setup)
- npm

## Local setup

```powershell
npm install
npm run dev
```

Open <http://localhost:3000>. The seeded sample tasks and changes are stored in browser local storage. Use **Settings & status → Reset sample workspace** to restore the initial examples.

## Quality checks

```powershell
npm run typecheck
npm test
npm run lint
npm run build
```

Prisma uses the Prisma 7 config in `prisma7.config.ts`. After configuring a PostgreSQL URL in an ignored local environment file:

```powershell
npm run db:validate
npm run db:generate
```

No database migration has been applied. Never point migration commands at production without a reviewed migration and backup plan.

## Configuration

Copy `.env.example` to `.env` for local Prisma configuration or `.env.local` for Next.js runtime settings. Keep credentials out of version control and screenshots. Empty placeholders do not connect services. Current app screens report unconfigured integrations accurately; setting credentials alone will not enable integrations until server adapters are implemented.

## Documentation

- [Understand](docs/understand/problem-brief.md) and [research notes](docs/understand/research-notes.md)
- [Product requirements](docs/plan/product-requirements.md), [architecture](docs/plan/architecture.md), [data model](docs/plan/data-model.md), and [implementation plan](docs/plan/implementation-plan.md)
- [Lifecycle evidence pack](docs/evidence/README.md)

## Security and known limitations

- No authentication or server authorization is implemented.
- Evidence metadata lives in browser local storage; selected file bytes are discarded and never uploaded.
- Demo assessment checks only explicit criterion links. It does not inspect evidence content, infer completion, or provide AI confidence.
- Human decisions are local demo records and are not a tamper-proof audit log.
- Do not deploy this version publicly for real user data. Complete the security, persistence, storage, and auth milestones first.
