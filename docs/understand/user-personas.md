# User personas (working hypotheses)

These personas are role-based design hypotheses inferred from the requested product capabilities. They are not based on interviews, analytics, or external validation.

## Requester / task owner

**Goal:** Make the expected result clear and decide whether submitted work meets the bar.

**Needs:** Structured, editable acceptance criteria; a clear assignment; evidence and assessment in one place; reviewer control; a durable record of decisions.

**Pain hypothesis:** A completion message can leave the requester to locate files, infer which requirements they support, and ask follow-up questions.

**MVP path:** Create task → define criteria → assign contributor → inspect submission → approve or request changes with an explanation.

**Risks to avoid:** Treating a model score as approval; criteria that cannot be meaningfully assessed from submitted evidence; reviewers approving without seeing limitations.

## Submitter / contributor

**Goal:** Complete the work and demonstrate clearly how it meets each requirement.

**Needs:** Unambiguous criteria; supported upload formats and limits; ability to add context and connect evidence to criteria; visible processing state; actionable reviewer feedback; preserved prior submissions.

**Pain hypothesis:** Evidence may be scattered or submitted without clear mapping to the requested outcome, leading to avoidable review cycles.

**MVP path:** Open assigned task → understand criteria → upload and describe evidence → submit → address requested changes → resubmit.

**Risks to avoid:** Lost uploads, silent processing failures, unclear AI-generated statements, or revision replacing the record of what was previously reviewed.

## Workspace administrator

**Goal:** Ensure the right people can access workspace tasks and evidence.

**Needs:** Membership controls, role visibility, secure defaults, audit history, and confidence that private files are not public.

**Pain hypothesis:** Without explicit ownership and access rules, collaboration and confidential evidence are difficult to govern.

**MVP path:** Create/manage workspace → invite or add members → assign access → review membership and activity.

**Risks to avoid:** Cross-workspace data access, overpowered service credentials in clients, and accidental public file access.

## Product assumptions to validate

- Teams have distinct requester and submitter responsibilities often enough to warrant separate roles.
- Per-criterion evidence mapping is more useful than a single undifferentiated attachment list.
- Reviewers want AI to assist with evidence interpretation but retain the final decision.
- Append-only submission and decision history is valuable even for an MVP.
- Workspace-level membership is a suitable first access-control model.
