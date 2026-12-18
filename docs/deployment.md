# Deployment readiness

## Current status

The repository is not production-verified. This source review did not access a target database or Supabase project, so it does not establish whether migrations, roles, buckets, or Storage policies have been applied there. A production deployment must wait for an authorized migration-history review, isolated database/security testing, and the manual work below.

## Intended services

- Next.js application on Vercel.
- Supabase Auth and PostgreSQL.
- Private Supabase Storage.
- Explicitly configured AI provider, with user disclosure for hosted providers.

The runtime uses `DATABASE_URL`. The current Prisma CLI configuration intentionally allows only a local `proofpilot_test` database via `PROOFPILOT_LOCAL_MIGRATION_URL`. It does not provide a production migration path. Do not change that guard casually; production migration operations need a separately reviewed owner-controlled process.

## Checklist

1. Review [manual setup checklist](./manual-setup-checklist.md) and [database security design](./review/database-security-design.md).
2. Create a dedicated, disposable PostgreSQL/Supabase test project and provision a restricted runtime role.
3. Apply and validate migrations only in that isolated project using an approved migration process.
4. Inspect existing Storage policy state; configure a private bucket with the exact 4 MiB limit and MIME allowlist; review and apply the lease-aware Storage SQL separately.
5. Test Auth callbacks, RLS, effective grants, Storage pending/stored access, upload races, reconciliation, and cross-workspace denial.
6. Configure Vercel variables and verify hard upload and reconciliation execution caps. The three-upload guarantee remains conditional on the upload cap described in [global concurrency](./upload-concurrency.md).
7. Configure domain/Auth callback URLs, provider disclosure, backups, retention, and recovery.
8. Run post-deployment smoke tests with synthetic data before any real evidence.

Vercel Hobby/free plans are not a guarantee of free or unrestricted production use. Verify current eligibility, execution limits, quotas, and provider terms before deployment.
