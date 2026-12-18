# M-4 Testing Guide

## Local checks completed

| Command | Result |
| --- | --- |
| `npm run db:generate` | Passed after Prisma schema updates. |
| `npm run db:validate` | Passed. |
| `npm run typecheck` | Passed. |
| `npm run lint` | Passed. |
| `npm test` | 18 files, 166 tests passed. |
| `npm run build` | Passed with Next.js 16.5.1. |

Focused tests cover bounded multipart upload behavior, three-slot acquisition/release, upload/reconciliation/verification leases, stale-token fencing contracts, requester RLS migration source, retry/audit counts, structural image/PDF validation, evidence integrity gates, workspace access, and static migration/security contracts.

Playwright was not run because the configured E2E suite writes to tracked screenshot evidence. No database or external service was accessed.

## Isolated PostgreSQL/Supabase suite still required

Use only `localhost:5432/proofpilot_test` or another explicitly identified ProofPilot-owned test database. Do not use shared or production credentials for this validation.

Required coverage:

- runtime role attributes and effective privileges;
- PUBLIC, anon, authenticated, and service-role access;
- RLS cross-workspace isolation and disabled-member denial;
- migration preflights and schema/trigger/policy behavior;
- slot claim/release, concurrent claims, and stale leases;
- evidence state/metadata constraints, active-upload exclusion, and expired-upload recovery;
- same-key verification concurrency, stale-run takeover, exact-token completion rejection, legacy rows, and requester RLS enforcement;
- reconciliation attempt exhaustion counts/audits, lease expiry, stale-worker rejection, and real Storage recovery;
- verification that the deployment host enforces `maxDuration = 30` before relying on 120-second slot leases;
- valid/corrupt PNG/JPEG/WebP/PDF fixtures, PDF page bounds, and oversized Storage objects;
- hosted pooler/TLS/request limits under controlled conditions.

No PostgreSQL migration, Supabase policy, or Storage operation was performed during this implementation.
