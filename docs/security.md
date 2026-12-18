# Security

## Implemented controls

- Authenticated API handlers obtain the user through server-side Supabase `auth.getUser()`.
- State-changing handlers check trusted origin; request bodies and route UUIDs are validated.
- Prisma operations run through `withAuthenticatedDatabase()`, which validates the user UUID and sets transaction-local `app.user_id`.
- Workspace checks are performed in application code and reinforced by proposed PostgreSQL RLS policies.
- Runtime SQL uses a restricted `proofpilot_runtime` role; upload-slot rows are callable only through narrow functions.
- Evidence remains private. Uploads use server-generated paths, size/MIME/signature checks, and SHA-256. Verification checks downloaded bytes before invoking a provider.
- Hosted AI requires explicit disclosure. AI output is constrained and cannot approve a task.
- Responses and reconciliation error categories avoid raw evidence and provider/database details.

## Not externally verified

This repository review did not inspect any target Supabase or PostgreSQL migration history, role, RLS policy, Storage policy, or bucket setting; their applied state is unknown. Effective ACLs, role inheritance, cross-workspace denial, and Storage behavior require an isolated Supabase/PostgreSQL test project. The SQL files under `prisma/migrations/` and `docs/plan/supabase-storage-policies.sql` describe repository source, not verified live state.

The application has no broad service-role credential. Reconciliation is authenticated and limited to the caller's own pending evidence. Unattended reconciliation needs a separately approved, least-privilege worker identity that can read matching pending objects.

See [database security design](./review/database-security-design.md), [M-4 security model](./plan/M4_SECURITY_MODEL.md), and [manual setup checklist](./manual-setup-checklist.md).
