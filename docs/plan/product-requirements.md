# MVP product requirements

## Implementation status

These requirements remain the target. Current code has a working local demo and an authenticated code path, but external credentials and target database state are not verified. Task creation, criteria revisions, uploads, text/PDF extraction, submission, optional AI assessment, explicit approve/request-changes, and persisted activity events are implemented in code. Cross-workspace runtime integration, invited users, assignees, granular reviewer roles, evidence downloads, criterion linking UI, deletion/retention, full end-to-end persistent flow, upload/authentication/general operation rate limiting, malware scanning, and production operations are incomplete or unverified. Verification starts have a source-level PostgreSQL-backed cap of ten new runs per requester per rolling hour; target migration state and integration behavior remain unverified. “Implemented” here describes code presence, not live service acceptance.

## Status and evidence

Proposed requirements derived from the project brief. Product details marked **Decision needed** require owner input. This document is not user-validated research.

## Roles and access

- A user belongs to one or more workspaces.
- Workspace membership carries an MVP role: `OWNER`, `MEMBER` (exact privileges to be finalized).
- A task records creator/requester and assigned submitter. Reviewer identity is recorded on each decision.
- All reads and writes are authorized against the workspace and task on the server. **Decision needed:** permit creator to be reviewer; define membership invitation and role administration.

## Functional requirements

### Tasks and criteria

- Authenticated authorized user creates a task with title, description, requester, assignee, and at least one acceptance criterion before publication.
- Criteria have stable IDs, text, display order, and lifecycle/version association. Published criteria are frozen for a submission; edits require a new task revision or explicit re-open policy.
- Task lifecycle proposed: `DRAFT → OPEN → SUBMITTED → IN_REVIEW → APPROVED | CHANGES_REQUESTED`; a resubmission returns to `SUBMITTED`. Record transitions and actors. **Decision needed:** whether `IN_REVIEW` is user-visible and whether tasks can be cancelled.

### Evidence and submissions

- Submitter uploads evidence only to an authorized task, in an allowlisted type and configured size/count limits.
- Evidence uploads are private, assigned opaque storage keys, and stored with owner, checksum, detected MIME type, original name metadata, size, upload state, and submission version.
- A submission is immutable after submission. Resubmission creates another version; prior evidence and reviews remain addressable.
- Evidence may link to one or more criteria and include a user-authored note. Upload and processing states are visible and failures actionable.

### Assessment

- Every criterion result is `SUPPORTED`, `PARTIALLY_SUPPORTED`, `NOT_SUPPORTED`, or `INCONCLUSIVE`, includes a concise rationale, uncertainty/limitations, and references one or more exact evidence items/versions or explicitly records no supporting evidence.
- AI assessment is advisory, never an approval. Provider, model, mode (`AI` or `DEMO`), prompt/schema version, timestamp, and safe error state are recorded.
- Invalid/unavailable credentials, provider errors, unsupported evidence, extraction uncertainty, or ungrounded output produce a visible inconclusive/error state, never a fabricated successful assessment.
- Demo mode uses deterministic rules/fixtures and visible `DEMO` labeling; do not present it as model output or proof of actual work.

### Human review and history

- Authorized reviewer must explicitly choose approve or request changes. A change request requires a reason; approval records reviewer and timestamp.
- Decision applies to a specific submission version and is never inferred from assessment.
- Activity timeline records task creation/publication, assignment, criteria edits, upload, submission, processing/assessment completion or failure, review decision, and resubmission with actor/time and relevant entity IDs.
- Users can see evidence references and rationale behind every criterion assessment.

## Measurable MVP acceptance criteria

1. An authorized user can create a draft task, add and reorder criteria, assign a member, and publish only with at least one non-empty criterion.
2. An unauthorized or cross-workspace user cannot read or mutate the task through UI or API.
3. An assigned submitter can upload a supported file, see its processing state, link it to a criterion, and submit a version. Unsupported types and over-limit files are rejected with a safe, actionable error.
4. Submitting a second version preserves the first submission and its evidence, assessments, and review decision.
5. Assessment results include a result for every submitted criterion and evidence references that resolve to evidence in that exact submission version; absent or uncertain support is inconclusive.
6. When no hosted provider is configured, a user can complete an end-to-end flow with the explicitly selected deterministic provider. Results are labeled demo mode and no external provider call is attempted.
7. When AI is enabled, malformed, unavailable, or ungrounded model output cannot be stored as a supported criterion result without server-side schema and evidence-reference validation.
8. Reviewer can explicitly approve a submission or request changes with a reason; decision includes reviewer/time/version and appears in history.
9. A timeline shows the ordered, actor-attributed events for the above flow, including failed processing where applicable.
10. Automated tests cover authorization boundaries, input/file validation, lifecycle transitions, evidence-grounding validation, demo fallback, review decisions, and audit event creation. CI runs lint, typecheck, unit/integration tests, and production build; Playwright covers the primary user journey.

Numeric operational targets (latency, file limits, availability, costs, accuracy) need owner decisions before release; do not invent thresholds.

## Non-functional requirements

- **Security:** server-side validation and authorization, private object storage, least privilege, secrets only server-side, upload and download controls, rate limits, safe rendering, dependency updates.
- **Reliability:** idempotent submission/assessment requests where appropriate, durable state transitions, retry-safe processing, surfaced failure states.
- **Explainability:** criterion-level rationale, exact evidence references, limitations, and provenance.
- **Privacy:** collect minimal personal data, avoid logging file contents/secrets, define retention/deletion and access/export policies before production.
- **Accessibility:** semantic controls, keyboard use, clear status text, sufficient contrast, screen-reader labels.
- **Operability:** structured redacted logs, correlation IDs, health/build visibility, provider/storage failure visibility, and documented recovery procedures.
- **Performance/scaling:** establish baselines after usage assumptions and hosting/database plans are chosen.

## Out of scope for MVP

Automated final approval; custom workflow builder; billing; public evidence links; broad integrations; arbitrary code execution; guaranteed OCR/vision on every file; regulatory certification; advanced analytics; enterprise SSO; multi-region deployment.
