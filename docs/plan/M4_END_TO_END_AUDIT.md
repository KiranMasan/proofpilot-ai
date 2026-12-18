# M-4 End-to-End Repository Audit

## Scope and status

Reviewed against the final master prompt on 2026-12-16. This is a source review only. No Supabase, PostgreSQL, Storage, hosted AI, Vercel, or production environment was contacted; no migration/deployment was run.

The repository contains a deterministic browser-local demo and an authenticated backend implementation. Core source paths for tasks, evidence, verification, human review, and activity history exist. This is **development-ready source, not production-verified**.

## Repository controls

| Area | Source status | External verification |
| --- | --- | --- |
| Authentication and routes | Server-side Supabase identity, origin checks, UUID/body validation, workspace checks | Supabase Auth/callbacks NOT VERIFIED |
| Workspace isolation | Scoped Prisma transaction sets `app.user_id`; runtime migration proposes RLS and narrow grants | Runtime role, grants, RLS, cross-workspace tests NOT VERIFIED |
| Upload capacity | Three permanent PostgreSQL slot rows; `SKIP LOCKED`; owner identity, unique lease token, exact-token release; acquire before body reads | PostgreSQL concurrency and effective ACLs NOT VERIFIED |
| Evidence integrity | Upload hashes actual bytes; verification checks downloaded size, signature/MIME, and SHA-256 before provider execution | Live Storage read behavior NOT VERIFIED |
| Reconciliation | Bounded own-uploader claims, DB-clock leases, retry cap/backoff, terminal integrity failure, stale-token checks | Storage and multi-session database behavior NOT VERIFIED |
| Verification/reviews | Attempt records, locking/recovery, result constraints, review request hashes/idempotency and human decisions | Provider/database race behavior NOT VERIFIED |
| Private Storage | Preparation SQL supports stored member reads and uploader-only pending reconciliation | Bucket settings/policies NOT APPLIED |
| UI | Demo and authenticated app surfaces exist | Full browser E2E is separate and not implied by unit/API tests |

## Important limitations

- The authenticated APIs use workspace-wide member access; invitations, role administration, dedicated reviewer permissions, and several P2 features remain incomplete.
- Reconciliation endpoint is authenticated and processes only the caller's own pending evidence. Unattended reconciliation needs a separately approved least-privilege worker identity.
- The upload lease guarantee relies on the hosting platform enforcing the route's 30-second execution cap; another host needs an equivalent hard cap or reviewed lease renewal.
- `sha256` remains nullable for legacy data. Verification fails closed; no metadata-only backfill is permitted.
- The Prisma CLI config is intentionally local-only. A separately reviewed owner-controlled process is needed for remote migrations.
- The `proofpilot_runtime` role and effective Supabase privileges have not been verified.

## Deferred external validation

Use only a dedicated disposable project and synthetic evidence to validate migrations, role attributes/ACLs, RLS, Storage policies, global slot contention, reconciliation, Auth callbacks, AI-provider disclosure, and end-to-end flows. Report each as PASS/FAIL/NOT RUN/NOT VERIFIED based on observed results; static tests are not live database evidence.

See [testing](../testing.md), [deployment](../deployment.md), and the [manual setup checklist](../manual-setup-checklist.md).
