# Architecture

## Current implementation

ProofPilot has a browser-local deterministic demo and an authenticated App Router backend. Server routes authenticate with Supabase Auth, scope Prisma work through `withAuthenticatedDatabase()`, and use a PostgreSQL transaction-local user ID for RLS. Evidence bytes are stored in a private Supabase Storage bucket; the database stores metadata, an opaque storage path, and SHA-256.

The backend includes workspace/task APIs, submissions, evidence upload and signed downloads, provider-based verification, explicit reviews, and task activity. AI assessment is advisory; only an authorized human review changes the task to a final review state.

## Trust boundaries

- Browser requests are untrusted; route handlers validate origin, identity, parameters, and bodies.
- PostgreSQL data operations use the scoped transaction helper and a restricted runtime role.
- Storage uses the user's Supabase session. No service-role key is used by application code.
- Hosted AI providers are invoked only after explicit disclosure and evidence integrity checks.
- Reconciliation processes only the authenticated uploader's pending evidence.

## Deployment status

The source and proposed SQL are not proof that external systems are configured. Supabase Auth, PostgreSQL, Storage policies, hosted AI, Vercel, global concurrency behavior, and multi-user authorization remain unverified. The deterministic demo is the available local fallback.

See [database](./database.md), [security](./security.md), [deployment](./deployment.md), and the detailed [architecture notes](./plan/architecture.md).
