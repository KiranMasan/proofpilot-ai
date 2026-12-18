# M-4 Deployment Checklist

## Repository source

- [x] Prisma schema includes evidence upload/reconciliation leases, verification execution leases, and three global upload slots.
- [x] Proposed migrations define slot/reconciliation state; a forward migration checks trusted identity on slot acquisition/release.
- [x] Forward migrations add evidence and verification DB-time leases, token-fenced finalization, and authenticated requester checks on new verification inserts.
- [x] Storage upload paths carry the current upload lease token; the proposed Storage INSERT policy checks that token and its database-time expiry.
- [x] New verification runs have a PostgreSQL-backed limit of ten per requester per rolling hour; same-key replay and active-run responses are preserved.
- [x] PDF parsing has a ten-second deadline and strict error handling; image-only PDFs are stored but are not treated as analyzed.
- [x] Reconciliation processes one record per request to avoid queuing sequential work under multiple concurrent leases.
- [x] Uploads acquire a PostgreSQL slot before body reads.
- [x] Upload, reconciliation, and verification validate bounded file structure in addition to size, signature/MIME, and SHA-256.
- [x] Authenticated reconciliation uses bounded claims, DB-clock leases, retries, terminal integrity failures, and stale-worker protection.
- [x] Storage policy proposal allows pending-object reads only to the uploader for reconciliation.
- [x] Required repository documentation is available under `docs/`.

## Local checks

Run and report actual results with `npm run db:validate`, `npm run db:generate`, `npm run typecheck`, `npm run lint`, `npm test`, and `npm run build`. Vitest/static tests do not prove database or Storage behavior.

## External work not performed

- [ ] Provision or verify `proofpilot_runtime`.
- [ ] Inspect target migration history and apply reviewed migrations using a separately approved owner-controlled process; the checked-in Prisma CLI config is local-only.
- [ ] Use a controlled cutover for the lease migrations: pause/drain old upload and verification handlers before enabling lease recovery; old code cannot honor the new fencing tokens.
- [ ] Verify effective ACLs, RLS, `SKIP LOCKED`, and slot concurrency in isolated PostgreSQL.
- [ ] Race stale and active upload/verification workers in PostgreSQL; verify no stale lease can finalize and all recovery/audit counts match persisted rows.
- [ ] Inspect existing Storage policies, create/verify the private bucket, and apply/test the reviewed lease-aware policy SQL in isolation.
- [ ] Configure pooled runtime database access and verify TLS/connection limits.
- [ ] Decide whether authenticated operator reconciliation is sufficient or provision a least-privilege background worker.
- [ ] Configure and verify Vercel execution caps, Auth callbacks, and required environment variables.
- [ ] Confirm the hosting platform enforces the upload route's 30-second hard execution cap. The 120-second slot lease is not renewed; without that cap, expired-slot reclamation may temporarily exceed three active uploads.
- [ ] Confirm the hosting platform enforces the reconciliation route's 60-second hard execution cap; database lease recovery remains the fallback if an invocation is terminated.
- [ ] Run synthetic-data end-to-end smoke tests before real evidence.

No Supabase, Vercel, or production infrastructure was modified. No migration, deploy, commit, or push was performed.
