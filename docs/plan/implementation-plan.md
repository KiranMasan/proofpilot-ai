# MVP implementation plan

## Current delivery status

The initial demo and authenticated backend slice have been built. Local validation history is recorded in `docs/evidence/lifecycle-log.md`. Provider-neutral adapters and mocked tests have since been added. No PostgreSQL/Supabase/hosted AI integration, migration execution, remote CI, or Vercel deployment has been confirmed.

Milestone 0: Supabase Auth and initial P0 were selected from the supplied continuation note; remaining product details (workspace invitations, reviewer roles, retention, policy and production costs) still require owner decisions.

Milestone 1: **Code implemented, locally checked.** Supabase SSR auth, environment guards, API schemas, server-only Prisma factory, database config, CI-compatible schema generation. Live credentials remain missing.

Milestone 2: **Basic path implemented, external verification pending.** Supabase user-to-app user/workspace provisioning and membership-scoped API checks are in place. Cross-workspace PostgreSQL integration tests and invitations/role administration are missing.

Milestone 3: **Partial.** Authenticated UI/API creates tasks, revisions criteria through the API, soft archives tasks, and records audit events. UI does not yet expose full editing, assignees, or membership roles.

Milestone 4: **Code implemented; external validation pending.** Private Storage upload now uses a database-time upload lease and token-fenced finalization; bounded structural checks supplement signature/MIME, size, and hash validation. Reconciliation excludes active uploads, recovers expired leases, and fences stale workers. The target's bucket-policy state is unknown; live RLS/Storage recovery is unverified. Delete, malware scanning, unattended cross-user cleanup, and multi-file upload UX remain unimplemented.

Milestone 5: **Implemented locally, external integrations unverified.** Gemini, Groq, Ollama, and deterministic adapters, schema/grounding checks, hosted-provider disclosure, provider provenance, and inconclusive failure paths are implemented with mocked tests. No live provider call or provider quality claim has been made. A PostgreSQL-backed verification-start limiter allows at most ten new runs per requester in a rolling hour; upload/authentication/general operation rate limiting and a durable queue remain absent.

Milestone 6: **Partial.** Approval/request-changes endpoint, override reason and task history are implemented. Reviewer role policy, reject UI, persistent-flow E2E and PostgreSQL integration tests remain.

Milestone 7: **Not ready to ship.** No service setup, migration, external CI, backup/restore drill, operational metrics, retention policy, security review or deployment has been completed.

Milestones are intentionally small and sequenced by dependency. Dates, effort, and staffing are not estimated because no team capacity was provided. Each milestone should be reviewed before expanding scope.

## 0. Resolve product and platform decisions

Choose first work domain, auth/invitation model, reviewer/self-review policy, evidence formats/limits, storage and database providers, queue strategy, retention/deletion rules, and demo success targets. Record decisions and update the assumptions ledger.

**Exit:** decisions needed for schema, authorization, safe uploads, and deployment are recorded.

## 1. Foundation and developer workflow

Add selected dependencies and shadcn/ui setup; establish server/client module boundaries, environment validation, lint/typecheck/test scripts, Vitest and Playwright configuration, GitHub Actions, and documented local setup. Read installed Next docs before route/runtime/caching implementation.

**Exit:** clean install, lint, typecheck, unit tests, and build run in CI; no secrets required for deterministic checks.

## 2. Identity, workspace, and authorization

Integrate chosen auth provider; create user/workspace/membership schema and migrations; implement server-side workspace access checks and test cross-workspace isolation.

**Exit:** users can access only workspaces/tasks allowed by policy; authorization tests pass.

## 3. Task and criteria lifecycle

Implement task create/edit/publish, criteria ordering/revision behavior, assignment, status transitions, and initial audit timeline.

**Exit:** an authorized requester can publish a task with criteria and assign a workspace member; invalid transitions rejected and audited.

## 4. Private evidence submission

Implement allowlisted file validation, upload state, private Supabase storage flow, metadata/checksum persistence, criterion links, submission versioning, safe download authorization, and processing errors.

**Exit:** assigned submitter can submit a version; unsupported/oversized files are rejected; cross-workspace downloads denied; earlier versions remain addressable.

## 5. Explainable assessment and demo mode

Maintain provider-neutral assessment schema, deterministic demo adapter, optional hosted/local provider adapters, normalized output validation, evidence grounding checks, failure/inconclusive paths, provenance persistence, and redacted logs.

**Exit:** demo mode works without credentials and is visibly labeled; invalid provider responses cannot produce accepted grounded results; every criterion gets a traceable result.

## 6. Human review and revision loop

Implement reviewer authorization, explicit approve/change-request actions, required change reason, version-scoped decisions, task status synchronization, and complete activity events.

**Exit:** reviewer cannot silently accept based on AI; decisions and resubmissions preserve history.

## 7. Product polish and release readiness

Complete accessible task/submission/review UI, loading/error/empty states, primary Playwright journey, operational metrics, retention/deletion procedures, backup/restore plan, and Vercel environment/migration runbook.

**Exit:** acceptance criteria in product requirements pass; production readiness gaps are documented and owner-approved.

## Checks by milestone

- Every change: lint, TypeScript, relevant Vitest coverage, migration validation, and production build as applicable.
- Authorization and persistence: integration tests against isolated PostgreSQL.
- Storage: adapter tests with fake storage plus staging smoke test using private bucket.
- AI: deterministic contract tests; provider adapter tests mocked; never assert unverified model quality as fact.
- User flow: Playwright for task creation → evidence submission → assessment → explicit review → change/resubmission path.
- CI: no production secrets; deterministic fixtures; migrations checked without mutating production.

No checks have been run for the proposed application features because this assignment is documentation and planning only. Report actual checks when implementation begins; never claim planned checks passed.
