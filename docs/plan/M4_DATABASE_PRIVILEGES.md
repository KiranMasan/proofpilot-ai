# M-4 Database Privileges

## Intended runtime role

`proofpilot_runtime` must be:

- LOGIN
- NOINHERIT
- NOSUPERUSER
- NOBYPASSRLS
- NOCREATEDB
- NOCREATEROLE
- NOREPLICATION

It must not own application tables, own the public schema, own the database, have role memberships, or have CREATE, DELETE, TRUNCATE, REFERENCES, or TRIGGER privileges.

## Source migration changes

The runtime migration now:

- Uses valid column-level revoke statements.
- Grants only reviewed SELECT/INSERT table privileges.
- Grants narrow column UPDATE privileges for mutable application fields.
- Keeps Evidence identity, Storage path, filename, MIME, size, SHA-256, and upload timestamps immutable.
- Keeps VerificationRun attempt and attempt identity immutable.
- Verifies PUBLIC and service-role effective access.

The M-4 migration adds two SECURITY DEFINER slot functions with fixed search paths and grants EXECUTE only to `proofpilot_runtime`. Runtime table access to `UploadSlot` is revoked.

## Verification commands

Run only against an isolated approved database. Effective privilege verification must include direct ACLs, inherited/membership privileges, role attributes, sequence privileges, PUBLIC defaults, RLS policies, and SECURITY DEFINER owners.

No Supabase role or privilege operation was performed.
