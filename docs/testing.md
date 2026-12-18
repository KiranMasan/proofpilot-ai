# Testing

## Local commands

```powershell
npm run db:validate
npm run db:generate
npm run typecheck
npm run lint
npm test
npm run build
npm run e2e
```

The database validation and generation scripts do not connect to a database. Unit/API tests use Vitest. Playwright coverage is separate and may require a running app.

## Coverage and limitations

The source tests cover request validation, route behavior, evidence integrity, review idempotency, and static database/Storage SQL contracts. Mocks and static SQL assertions do not prove PostgreSQL behavior.

No isolated PostgreSQL integration test has been executed. In particular, real RLS/ACL behavior, multiple-session slot contention, `SKIP LOCKED`, migration execution, Supabase Storage policies, and production deployment remain NOT VERIFIED. Never point tests or migrations at a production database.
