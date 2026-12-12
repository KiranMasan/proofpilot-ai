# Research notes and evidence ledger

## Research performed

This initialization pass inspected the repository and the locally installed Next.js documentation. No user interviews, surveys, analytics, competitor research, or external market validation were performed. No external sources were used.

## Confirmed repository facts

- `package.json` declares a private `proofpilot-ai` package at version `0.1.0`.
- Current dependencies are Next.js `16.5.1`, React/React DOM `19.3.1`, Tailwind CSS `4.3.3`, and TypeScript support. Installed dev tooling includes ESLint and Tailwind's Turbopack integration.
- Scripts are `dev`, `build`, `start`, and `lint`. There is no test script.
- `app/page.tsx` is the stock starter screen; `app/layout.tsx` uses the default generated metadata and Geist fonts.
- `.env.example` lists `DATABASE_URL`, `DIRECT_URL`, `OPENAI_API_KEY`, `OPENAI_MODEL`, `NEXT_PUBLIC_APP_URL`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, and a storage bucket name. This proves names are documented, not that services or credentials exist.
- No Prisma schema, migrations, API route handlers, auth, test suites, Playwright/Vitest config, GitHub Actions workflow, or Vercel config was found in the inspected tracked project paths.
- The local Next.js docs identify App Router as file-system based and state pages/layouts are Server Components by default. Route Handlers are documented as the HTTP endpoint convention. Current project configuration enables `cacheComponents`, partial prefetching, and `experimental.agentFeedback`.

## Product facts from the project brief

The target users, capability list, technology choices, non-negotiable trust rules, and desired demo mode in `problem-brief.md` are supplied by the project owner. They are requirements, not evidence of demand or usability.

## Assumptions (unverified)

- A workspace boundary is needed for MVP collaboration and authorization.
- Users authenticate before accessing tasks or files.
- A task has one requester, one or more criteria, and one assigned submitter in the simplest workflow.
- Evidence is versioned per submission, and criterion assessments refer to evidence IDs and versions.
- MVP can start with image, PDF, and plain text uploads, subject to explicit size/count limits and safe processing.
- A reviewer may be distinct from the requester; the default authorization policy remains undecided.
- “Demo mode” can be deterministic and clearly labelled while exercising the same review flow without model credentials.
- Activity history should be append-only at the application layer; tamper-evident or legally compliant audit storage is out of MVP scope unless required.
- There is no numeric MVP success target until the owner sets a baseline or explicitly chooses challenge-demo targets.

## Questions for validation

1. What kind of work is the first target (for example, creative deliverables, operational tasks, software changes, or compliance evidence)?
2. Who is the primary buyer/operator and who is the day-to-day reviewer?
3. What causes the most costly ambiguity or rework today?
4. Which evidence types and size limits are essential, and can evidence contain personal or regulated data?
5. Do submitters need to see AI assessment before reviewer decision? Can submitters appeal or comment?
6. Is self-review allowed? Who can invite members, assign tasks, and view history?
7. What data retention/deletion, export, and audit guarantees are expected?
8. What does success for the one-month challenge mean, and which numeric targets should be used?

## Research integrity

Do not turn the assumptions above into claims about user behavior, market size, accuracy, or business impact. Update this file with dated evidence and source/method notes when validation occurs. An absence of evidence is not evidence that a need does not exist.
