# Database

## Runtime

PostgreSQL is accessed server-side through Prisma 7 and `@prisma/adapter-pg`. `DATABASE_URL` is the runtime connection. The Prisma CLI config intentionally accepts only `PROOFPILOT_LOCAL_MIGRATION_URL` pointing to `localhost:5432/proofpilot_test`; it does not permit accidental remote migration execution.

All authenticated Prisma calls must use `withAuthenticatedDatabase(userId, callback)`. The verified user ID is set transaction-locally before any query. Keep transactions short and do not hold them open during Storage or AI requests.

## Schema and migrations

Prisma models cover users, workspaces/memberships, tasks/criteria, submissions/evidence, verification runs/results, reviews, audit events, and upload slots. Evidence SHA-256 remains nullable for legacy compatibility; verification rejects missing or invalid hashes.

Migrations are ordered in `prisma/migrations/`. The source adds integrity/reconciliation/upload-slot fields and functions, hardens the slot functions and constraints, restricts evidence insertion to PENDING rows for eligible current submissions, adds verification request fingerprints/idempotency and execution leases, and creates the verification-start rate-limit index. Nullable request fields preserve historical runs. This review did not execute migrations or inspect a target migration history; applied state is unknown. Do not edit historical migrations that may have been applied; use forward migrations.

## Runtime role

The intended `proofpilot_runtime` role must be non-owner, `NOINHERIT`, `NOBYPASSRLS`, non-superuser, and have only reviewed table/column grants. The migration preflights role and RLS state. Create and verify this role only in a dedicated isolated environment before any external use.

## Local checks

```powershell
npm run db:validate
npm run db:generate
```

These commands validate/generate the Prisma client without connecting to a database. Isolated PostgreSQL migration, ACL, RLS, and concurrency tests have not been run.
