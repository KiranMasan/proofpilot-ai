# Proposed architecture

## System shape

Use a modular Next.js App Router application as the user interface and backend-for-frontend, PostgreSQL as the system of record, Prisma for typed persistence/migrations, Supabase Storage for private evidence objects, and an isolated verification service adapter for optional OpenAI calls. Deploy the web application on Vercel. CI runs on GitHub Actions.

```text
Browser
  └─ Next.js App Router (Server Components + small interactive Client Components)
       ├─ authenticated pages / task views
       ├─ Route Handlers: validated HTTP and upload/download orchestration
       ├─ application services: authorization, lifecycle, assessment, audit
       ├─ Prisma → PostgreSQL
       ├─ storage adapter → private Supabase Storage
       └─ verification adapter → OpenAI (optional) or deterministic demo provider
```

This is a proposal. The installed Next docs say pages/layouts are Server Components by default and describe `app/**/route.ts` Route Handlers. Keep privileged database, storage, and OpenAI clients in server-only modules. Prefer server-rendered data reads and narrow client components for interactive forms. Use Route Handlers for explicit API contracts and streaming/upload orchestration; avoid duplicating domain logic in handlers. App Router mutating functions may be considered later, but one API style should be selected consistently. Current config enables `cacheComponents`; authenticated task/evidence content must be treated as private dynamic data and never placed in shared caches without a reviewed cache policy.

## Suggested module boundaries

- `app/`: routes, layouts, loading/error boundaries, Route Handlers, presentation.
- `components/`: shared UI and shadcn/ui primitives.
- `lib/auth/`: session lookup and authorization policy.
- `lib/validation/`: Zod request/domain schemas.
- `lib/db/`: Prisma client and persistence adapters.
- `lib/storage/`: signed upload/download and object lifecycle adapter.
- `lib/verification/`: provider-neutral assessment contract, deterministic demo provider, OpenAI adapter, output grounding validator.
- `lib/audit/`: append-only event creation and timeline queries.
- `lib/application/`: task, submission, review use cases coordinating boundaries.
- `prisma/`: schema and migrations.
- `tests/`: unit/integration and Playwright suites.

## Request and service flow

1. Route Handler obtains authenticated identity and validates params/body with Zod.
2. Application service checks workspace membership, task role, and valid lifecycle transition.
3. Service performs database changes in a transaction, writing corresponding audit events.
4. External storage/provider work occurs outside long database transactions. Use pending states, stable idempotency keys, and persisted outcomes to recover from partial failures.
5. Response contains only authorized, purpose-specific data; never return service credentials, raw provider payloads, or internal storage keys.

## Proposed API contracts

All paths below are planned server Route Handlers; the current browser-local demo does not implement them. Require a session, workspace membership, authorization, and Zod validation on every request once the server API is built. Return JSON with stable opaque IDs and ISO-8601 timestamps. Use a consistent safe error envelope: `{ error: { code, message, requestId } }`.

| Method and path | Purpose | Expected result |
| --- | --- | --- |
| `GET /api/tasks?status=&q=&cursor=` | List authorized workspace tasks | `{ data: TaskSummary[], nextCursor }` |
| `POST /api/tasks` | Create task and initial criteria | `201 { data: TaskDetail }`; reject missing criteria or invalid members |
| `GET /api/tasks/:taskId` | Read task, criteria, status and latest review | `{ data: TaskDetail }` |
| `PATCH /api/tasks/:taskId` | Edit draft task or create a new criteria revision | `{ data: TaskDetail }`; reject immutable submitted revisions |
| `DELETE /api/tasks/:taskId` | Archive/delete eligible draft | `204`; preserve reviewed history and audit event |
| `POST /api/tasks/:taskId/evidence-upload` | Validate metadata and create a scoped upload intent | `201 { data: { evidenceId, uploadUrl, expiresAt } }`; never return service credentials |
| `POST /api/tasks/:taskId/submissions` | Finalize uploaded evidence into a new immutable version | `201 { data: Submission }`; idempotency key recommended |
| `POST /api/submissions/:submissionId/verification-runs` | Start deterministic checks and optional AI assessment | `202 { data: VerificationRun }`; rate-limited, failure state persisted |
| `GET /api/verification-runs/:runId` | Read criterion results and exact evidence references | `{ data: VerificationReport }` |
| `POST /api/submissions/:submissionId/reviews` | Explicit approve, request changes, or reject | `201 { data: Review }`; reviewer identity comes from session, not body |
| `GET /api/tasks/:taskId/activity` | Read authorized chronological activity | `{ data: AuditEvent[] }` |

Use `400` for invalid input, `401` for unauthenticated calls, `403` for forbidden workspace/action, `404` for unavailable entity (including cross-workspace IDs), `409` for invalid lifecycle/idempotency conflicts, `413` for upload size limit, `415` for unsupported media, `429` for rate limits, and `500/503` for safe internal/provider failures. Never expose whether a private object exists to an unauthorized caller.

## Runtime and asynchronous processing

For an initial challenge MVP, implement processing as explicit persisted states and a bounded server request only if supported by chosen Vercel runtime/time limits. Prefer a durable job/queue provider if extraction or assessment exceeds request limits. Do not rely on an untracked in-memory background task. **Decision needed:** queue provider, maximum processing duration, and file limits.

## AI boundary

Define a Zod assessment output schema and provider-neutral interface. Give the model only task criteria and safely extracted evidence content necessary for the assessment. Treat evidence as untrusted data and possible prompt injection; do not let it change system policy or invoke tools. Validate every referenced evidence ID against the exact submission. Preserve raw provider output only if justified, access-controlled, and retention-approved; otherwise store normalized output and provenance. Make demo mode an explicit provider with deterministic fixtures/rules, separate mode label, and no implication of model confidence.

## Deployment and environments

- Local: `.env.example` documents placeholders only; secrets remain in ignored `.env.local`.
- CI: isolated database/test fixtures, no production credentials, deterministic AI/storage adapters.
- Preview: isolated non-production project/schema/storage bucket and test accounts.
- Production: Vercel server environment, managed PostgreSQL, private Supabase bucket, restricted server keys, migrations run as an explicit deployment operation.
- Keep production data out of previews/tests. Define backup/restore and retention before launch.

## Observability

Use structured logs with request/correlation ID, event type, entity IDs, provider/mode, latency, and outcome. Redact tokens, file contents, signed URLs, and unnecessary personal data. Track upload/processing failures, assessment latency/errors, inconclusive rates, and reviewer decisions. Avoid logging prompts/evidence by default.

## Technical decisions requiring confirmation

- Authentication/session provider and account creation policy.
- Synchronous assessment versus durable queue.
- Direct browser-to-Supabase signed uploads versus server-proxied uploads.
- PostgreSQL hosting and Prisma connection pooling strategy on Vercel.
- Evidence allowlist, size/count limits, malware scanning and text extraction strategy.
- Retention, deletion, export, and audit immutability expectations.
