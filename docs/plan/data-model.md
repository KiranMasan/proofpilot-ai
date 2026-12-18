# Proposed data model

## Current Prisma schema status

The implemented schema is `prisma/schema.prisma`; its entity names are `AcceptanceCriterion`, `VerificationRun`, `CriterionResult`, `ResultEvidence`, and `Review`. Task criteria are revision-scoped via `Task.currentRevision` and `AcceptanceCriterion.revision`. Submissions capture `criteriaRevision` and a version. Evidence stores object path, detected type, byte size, SHA-256, extraction status, and bounded extracted text. `Task.archivedAt` supports soft archival. Verification runs record provider/model/mode/schema/prompt versions; results reference evidence IDs and locators. Review rows and `AuditEvent` preserve decisions and actions.

The app-table RLS/revoke and workspace-scoped runtime migrations are source-only and have not been applied. Server authorization is enforced by workspace-scoped Prisma queries; the proposed runtime role must remain private. The runtime migration adds trigger checks for criterion/result/evidence and review/task/submission relationships, but those constraints are not active until reviewed and applied. Criterion-to-evidence user annotations, assignment rules, invitations, and deletion/retention policy are not implemented. Do not treat the planned model below as an applied database state.

Relational PostgreSQL model proposal. Names and cardinalities are design assumptions pending product decisions. IDs should be opaque UUIDs (or another consistent non-enumerable identifier). Every workspace-owned entity is scoped through `workspaceId` and checked server-side.

## Entities

### User

`id`, `email` (normalized, unique according to auth provider), `displayName`, timestamps. Authentication provider owns credential/session details unless a chosen auth solution requires otherwise.

### Workspace

`id`, `name`, `createdByUserId`, timestamps, optional lifecycle status.

### WorkspaceMember

Composite uniqueness on `(workspaceId, userId)`; `workspaceId`, `userId`, `role` (`OWNER | MEMBER` initially), `joinedAt`, optional `disabledAt`. Restrict deletion or preserve actor identity required by history.

### Task

`id`, `workspaceId`, `title`, `description`, `status`, `createdByUserId`, `assigneeUserId`, `currentRevision`, timestamps. Unique/foreign-key constraints should prevent references to users outside workspace where practical; application authorization remains mandatory.

### Criterion

`id`, `taskId`, `revision`, `text`, `position`, `createdAt`, optional `archivedAt`. Criteria for a submitted revision are immutable. Task revisioning approach (snapshot table versus revision column) needs implementation-time decision.

### Submission

`id`, `taskId`, `version`, `submittedByUserId`, `status`, `submittedAt`, optional `supersedesSubmissionId`. Unique `(taskId, version)`. Submission captures the criteria revision used.

### Evidence

`id`, `workspaceId`, `submissionId`, `uploadedByUserId`, opaque `storageKey`, `originalFilename`, `detectedMediaType`, `byteSize`, `sha256`, `uploadStatus`, `processingStatus`, timestamps, optional safe extraction metadata. Never store a public URL as the access control mechanism.

### CriterionEvidence

Join table `criterionId`, `evidenceId`, optional `submitterNote`, created timestamp. Enforce that criterion belongs to the task revision used by the evidence's submission.

### AssessmentRun

`id`, `submissionId`, `mode` (`AI | DEMO`), `provider`, `model`, `promptVersion`, `schemaVersion`, `status`, timestamps, safe failure code. Store provenance without credentials.

### CriterionAssessment

`id`, `assessmentRunId`, `criterionId`, `result`, `rationale`, `limitations`, optional normalized uncertainty, created timestamp. Unique `(assessmentRunId, criterionId)`; require a result for every criterion in the snapshot.

### AssessmentEvidence

Join table connecting `criterionAssessmentId` to exact `evidenceId`, optionally with extracted page/region/quote locator and short supporting excerpt (only if privacy policy permits). Enforce same submission and criterion/task revision. This is the grounding chain.

### ReviewDecision

`id`, `submissionId`, `reviewerUserId`, `decision` (`APPROVED | CHANGES_REQUESTED`), required `comment` for changes requested, timestamp. Append a new decision for each reviewed version rather than overwriting prior outcomes.

### AuditEvent

`id`, `workspaceId`, `actorUserId` nullable for system events, `entityType`, `entityId`, `eventType`, timestamp, schema-versioned minimal JSON metadata, optional `requestId`. Application inserts; normal user paths cannot update/delete. This provides application-level history, not cryptographic tamper evidence.

## Relationships

```text
User ─< WorkspaceMember >─ Workspace ─< Task ─< Criterion
                                      ├─< Submission ─< Evidence
                                      │                 └─< CriterionEvidence >─ Criterion
                                      │                 └─< AssessmentRun ─< CriterionAssessment
                                      │                                      └─< AssessmentEvidence >─ Evidence
                                      └─< ReviewDecision
Workspace ─< AuditEvent
```

## Integrity and indexing

- Foreign keys with deliberate delete behavior; restrict cascade deletion of reviewed history.
- Unique `(workspaceId, userId)`, `(taskId, version)`, and `(assessmentRunId, criterionId)`.
- Index workspace/task list by `(workspaceId, status, updatedAt)`; submissions by `(taskId, version)`; evidence by `(submissionId, createdAt)`; audit by `(workspaceId, createdAt)`.
- Enforce state transitions and cross-entity consistency in application services and, where practical, composite constraints.
- Use transactions for submission creation plus audit event and review decision plus task state/audit update.
- Store file bytes only in private object storage. Database stores metadata/checksum and opaque key.
- Define retention and deletion behavior before production; do not silently delete audit-referenced actors or evidence.
