# ProofPilot AI problem brief

## Purpose

ProofPilot AI helps a person who requests work and a person who completes it agree on what “done” means, attach evidence to that work, and review that evidence against explicit acceptance criteria. Its tagline is: **Don't just claim work is done. Prove it.**

## Confirmed project facts

- This is a project for the Build with Codex: One-Month Challenge.
- The stated product objective is an AI-assisted work verification platform.
- The intended capabilities are task creation with acceptance criteria, evidence upload, per-criterion analysis, explainable AI-assisted results, human approval or change requests, and auditable history.
- The requested stack is Next.js App Router, TypeScript, Tailwind CSS, shadcn/ui, PostgreSQL, Prisma, Supabase Storage, OpenAI API, Zod, Vitest, Playwright, GitHub Actions, and Vercel.
- The repository currently contains the default Next.js starter page and layout. Its package includes Next.js 16.5.1, React 19.3.1, Tailwind CSS 4.3.3, TypeScript, and ESLint. It has no product data model, auth, tests, CI workflow, or configured database/storage/AI integration.
- The root `.env.example` names database, OpenAI, and Supabase settings, but does not configure them.

## Problem definition

Work completion is often communicated as a status or assertion, while the requester needs to determine whether the outcome satisfies a set of requirements. If the requirements, supporting material, review decision, and follow-up are spread across messages and files, the reviewer has to reconstruct the basis for a decision. ProofPilot aims to keep the task, criteria, evidence, criterion-level assessment, and explicit human decision together in one traceable workflow.

This is a product hypothesis based on the requested capabilities, not a claim that a market has been researched or that all teams experience this problem.

## Core users

1. **Requester / task owner**: defines the expected outcome and acceptance criteria, then reviews submitted evidence and decides whether to approve or request changes.
2. **Submitter / contributor**: performs the work, submits evidence against the task, and responds to requested changes.
3. **Workspace administrator**: manages membership, access, and workspace settings. This role is proposed because the product needs controlled access; it has not been validated with users.

One person may hold multiple roles in a small team. A reviewer may or may not be the task creator; that policy is an open decision.

## Primary user journeys

### A. Define and assign work

Requester creates a task, writes testable acceptance criteria, assigns a submitter, and shares the task. Task remains a draft until criteria are adequate and the requester publishes it.

### B. Submit evidence

Submitter opens an assigned task, reviews its criteria, uploads supported evidence, optionally associates evidence with particular criteria, adds context, and submits a review version. The system records who submitted it and when.

### C. Assess and review

The system validates and stores files, extracts only supported content, and produces a criterion-level AI assessment with evidence references, explanation, uncertainty, and model/mode metadata. Submitter and reviewer can see that it is advisory. Reviewer examines the evidence and assessment and explicitly approves or requests changes with a reason.

### D. Revise and audit

On a change request, submitter adds a new submission version without overwriting prior evidence. The reviewer can compare submissions and decisions. An authorized user can inspect the task activity history.

## MVP boundary

Proposed MVP: one workspace; authenticated users and membership; task and criteria lifecycle; assignment; versioned evidence submission for a small allowlist of file types; deterministic demo assessment when AI credentials are absent; optional OpenAI assessment when configured; explicit reviewer approval/change request; immutable-style append-only activity events; basic task and review screens.

Exclude initially: billing, public sharing, external integrations, custom workflow builder, automated approval, arbitrary file execution, OCR guarantees, advanced analytics, multi-region deployment, and enterprise SSO. These are scope proposals, not user-validated priorities.

## Success signals to instrument (targets require owner approval)

- Task creation completion rate and proportion of tasks with at least one criterion.
- Evidence submission completion rate and median time from task publication to submission.
- Share of criterion assessments linked to one or more evidence items.
- Reviewer decision completion rate and time from submission to decision.
- Change-request rate and resubmission completion rate.
- AI assessment failure/inconclusive rate, disagreement rate between AI and reviewer, and rate of reviewers overriding AI direction.
- Upload rejection and processing failure rates.

No numeric targets are asserted because no baseline or user evidence was supplied.

## Open decisions

- Who can create a workspace and invite members? Is signup open or invitation-only?
- Can creators review their own tasks? Are there task-level roles beyond requester and submitter?
- Which statuses and transitions are essential for the one-month challenge?
- Which file formats, maximum sizes, retention period, and privacy expectations should MVP support?
- Should AI assessment run automatically at submission or be explicitly requested?
- Is reviewer approval task completion, submission acceptance, or both?
- What quantitative acceptance targets and operational budget should govern MVP?
