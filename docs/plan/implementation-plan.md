# MVP implementation plan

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

Implement provider-neutral assessment schema, deterministic demo adapter, optional OpenAI adapter, normalized output validation, evidence grounding checks, failure/inconclusive paths, provenance persistence, and redacted logs.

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
