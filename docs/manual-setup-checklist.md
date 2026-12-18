# Manual setup checklist

No external service setup or migration was performed by this repository pass.

## Local Windows PowerShell checks

From the repository root:

```powershell
npm ci
npm run db:validate
npm run db:generate
npm run typecheck
npm run lint
npm test
npm run build
```

For the browser-local demo, set `DEMO_MODE=true` in `.env.local`, then run:

```powershell
npm run dev
```

Do not paste secrets into chat or logs. `.env.example` contains placeholders only.

## Before using an isolated backend

- [ ] Create a disposable, non-production PostgreSQL/Supabase project and identify it explicitly.
- [ ] Provision the restricted `proofpilot_runtime` role and verify no memberships, ownership, bypass, or excessive grants.
- [ ] Set server-only pooled `DATABASE_URL`; keep the local migration guard limited to localhost.
- [ ] Review all migrations in order and the schema before applying with an owner-controlled process.
- [ ] Create a private `proofpilot-evidence` bucket with a 4 MiB limit and exact MIME allowlist.
- [ ] Review and apply `docs/plan/supabase-storage-policies.sql` only after the application schema exists.
- [ ] Verify Auth redirect/callback URLs and test active/disabled memberships.
- [ ] Test cross-workspace database and Storage access with separate users.
- [ ] Verify three independent simultaneous uploads and that the fourth gets 429.
- [ ] Test reconciliation for pending/missing/corrupt objects and stale leases.

## Production and Vercel

- [ ] Review [deployment](./deployment.md); the current Prisma CLI config does not permit remote migrations.
- [ ] Configure production variables in Vercel without exposing server secrets in browser variables.
- [ ] Set Auth site/callback URLs and a custom domain if required.
- [ ] Confirm Vercel enforces the upload route's 30-second execution cap; do not assume another host has equivalent behavior.
- [ ] Decide and provision a least-privilege unattended reconciliation identity, or document an operator-run procedure.
- [ ] Configure backups, retention/deletion policy, monitoring, and recovery contacts.
- [ ] Run post-deploy Auth, task, upload, verification, review, signed-download, and denial smoke tests using synthetic evidence.
- [ ] Do not use real evidence until these checks pass.
