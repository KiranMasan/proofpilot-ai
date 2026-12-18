# M-4 Security Model

## Trust boundaries

- Supabase `auth.getUser()` identifies the authenticated user.
- `withAuthenticatedDatabase()` validates the UUID and sets transaction-local `app.user_id`.
- Workspace membership remains an application transaction decision and a database RLS policy.
- Evidence bytes are untrusted until size, signature/MIME, and SHA-256 validation succeeds.
- AI providers receive only evidence that passed integrity validation.
- Upload concurrency is database-backed; JavaScript state is never a source of truth.

## RLS and roles

The runtime migration continues to require a LOGIN, NOINHERIT, non-superuser role named `proofpilot_runtime` with no role memberships and no bypass-RLS capability. Application-table privileges are narrow table/column grants. The migration verifies PUBLIC, anon, authenticated, and service-role access rather than silently changing managed Supabase roles.

No DELETE or TRUNCATE privilege is granted to `proofpilot_runtime`. Evidence identity/file metadata is protected by a trigger and the runtime column privileges.

## Storage

The Storage policy SQL remains a preparation-only artifact. It permits authenticated reads only for active workspace members and STORED evidence. Direct upload is constrained to a PENDING row, matching storage path, eligible task, and owner. No public, UPDATE, or DELETE policy is created.

The proposed policies and bucket settings must be inspected and approved before external application.
