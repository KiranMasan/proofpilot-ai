# M-4 Implementation Report

## Status summary

- **Implemented in source:** bounded evidence upload handling, three-slot PostgreSQL upload concurrency, database-time upload and verification leases, token-fenced finalization, structural evidence validation, bounded authenticated reconciliation, requester-bound verification inserts, and forward database migrations.
- **Locally validated:** Prisma schema, TypeScript, lint, Vitest, and production build.
- **Not externally verified:** PostgreSQL migration execution, effective grants/RLS, Storage policies and recovery behavior, hosted provider limits, and deployment configuration.
- **Not deployed:** no Supabase, PostgreSQL, or Vercel changes were made.

## Main implementation areas

- Evidence uploads validate the request origin, authentication, task eligibility, content type, size, signature, and bounded image/PDF structure. A database-backed slot is acquired before reading multipart data, and the request body is bounded before parsing. PENDING rows hold an upload lease through Storage upload and token/expiry-fenced finalization.
- Verification checks stored evidence size, MIME signature, byte length, structural validity, and SHA-256 before provider execution. Requests require an idempotency key; completed retries replay, active retries return 202, expired RUNNING records can be atomically reclaimed, and stale workers cannot finalize after takeover.
- Reconciliation excludes active upload leases, recovers expired upload/reconciliation leases with audit events, checks actual Storage Blob size before copying, uses bounded claims and database-clock leases, and keeps terminal counts/reasons/audits aligned. The endpoint remains limited to the uploader's own pending evidence.
- Workspace provisioning locks the authenticated user and does not silently create a replacement workspace when access is disabled.
- Forward migrations harden upload-slot identity/leases, constrain new Evidence rows to eligible PENDING submissions, and add verification idempotency fields. Existing migration contents were preserved.
- Preparation and operational constraints are documented in the architecture, database, deployment, evidence-integrity, reconciliation, upload-concurrency, and security guides.

## Validation performed

| Command | Result |
| --- | --- |
| `npm run db:generate` | Passed after Prisma schema updates. |
| `npm run db:validate` | Passed. |
| `npm run typecheck` | Passed. |
| `npm run lint` | Passed. |
| `npm test` | Passed: 18 files, 166 tests. |
| `npm run build` | Passed with Next.js 16.5.1; all listed route surfaces generated. |
| `git diff --check` | Passed; only Git line-ending notices were emitted. |

Playwright was not run to avoid overwriting existing tracked screenshot evidence.

## Remaining work before production

1. Review and apply migrations only through an explicitly approved, isolated/production database process; the local CLI configuration remains restricted to `localhost:5432/proofpilot_test`. Use a controlled cutover because old application workers do not honor new lease tokens.
2. Verify migration behavior, runtime role attributes/effective grants, RLS isolation, concurrency, and transaction semantics against isolated PostgreSQL.
3. Configure and verify the private Storage bucket and policies, including pending-object recovery and bucket-level size/MIME limits.
4. Configure and test TLS, pooler compatibility, aggregate serverless connection capacity, and hosting request/runtime limits. Verify the hard 30-second upload route cap before relying on the unrenewed 120-second global slot lease.
5. Add a durable shared limiter for hosted verification/uploads and decide whether unattended cross-user reconciliation is required. The current reconciliation endpoint is authenticated and uploader-scoped.
6. Complete isolated end-to-end testing and obtain explicit approval before any Supabase or Vercel changes.

No live database, Supabase Storage, hosted AI provider, or deployment was accessed during this implementation.
