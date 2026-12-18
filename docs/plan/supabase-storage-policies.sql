-- PREPARATION ONLY. Do not run until the runtime role and application
-- migrations have been reviewed and applied in a dedicated test project.
-- Operator: run from the Supabase Dashboard SQL Editor as current_user=postgres.
-- Supabase grants postgres Storage policy-management privileges without making
-- it owner of storage.objects. Do not run as proofpilot_runtime. The helper is
-- SECURITY DEFINER because authenticated has no app-table SELECT grants; it
-- must be owned by postgres and exposes only a JWT-bound boolean authorization
-- check. Its fixed search_path, row_security setting and EXECUTE ACL are checked.
-- Browser clients have no general INSERT, UPDATE, or DELETE policy. The
-- authenticated API first creates a validated PENDING Evidence row with a
-- server-generated path ending in its current upload lease token; only that
-- row's owner can upload while that exact lease remains active.
-- Reconciliation may read only the caller's own PENDING object to recover an
-- interrupted upload. Normal workspace reads still require STORED evidence.

BEGIN;

DO $$
DECLARE b record; helper_owner oid; legacy_helper_owner oid;
BEGIN
  IF current_user <> 'postgres' THEN
    RAISE EXCEPTION 'Run this policy script as the Supabase postgres admin role, not proofpilot_runtime';
  END IF;

  SELECT id, public, file_size_limit, allowed_mime_types INTO b
  FROM storage.buckets WHERE id = 'proofpilot-evidence';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Create private bucket proofpilot-evidence with reviewed limits before applying Storage policies';
  END IF;
  IF b.public OR b.file_size_limit IS DISTINCT FROM 4194304 OR
     b.allowed_mime_types IS DISTINCT FROM ARRAY[
       'image/png', 'image/jpeg', 'image/webp', 'application/pdf', 'text/plain', 'text/csv'
     ]::text[] THEN
    RAISE EXCEPTION 'proofpilot-evidence must be private with 4194304 byte limit and exact app MIME allowlist';
  END IF;
  IF NOT (SELECT c.relrowsecurity FROM pg_class c WHERE c.oid = 'storage.objects'::regclass) THEN
    RAISE EXCEPTION 'RLS must be enabled on storage.objects';
  END IF;

  IF NOT has_schema_privilege(current_user, 'public', 'USAGE')
     OR NOT has_schema_privilege(current_user, 'public', 'CREATE') THEN
    RAISE EXCEPTION 'Supabase postgres must have USAGE and CREATE on public to own the authorization helper';
  END IF;
  IF NOT has_table_privilege(current_user, 'public."Evidence"', 'SELECT')
     OR NOT has_table_privilege(current_user, 'public."Submission"', 'SELECT')
     OR NOT has_table_privilege(current_user, 'public."Task"', 'SELECT')
     OR NOT has_table_privilege(current_user, 'public."WorkspaceMember"', 'SELECT') THEN
    RAISE EXCEPTION 'Supabase postgres must be able to read the four application tables used by the authorization helper';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_roles r
    WHERE r.rolname = current_user AND (r.rolsuper OR r.rolbypassrls)
  ) AND EXISTS (
    SELECT 1 FROM pg_class c
    WHERE c.oid IN (
      'public."Evidence"'::regclass, 'public."Submission"'::regclass,
      'public."Task"'::regclass, 'public."WorkspaceMember"'::regclass
    ) AND (c.relowner <> (SELECT oid FROM pg_roles WHERE rolname = current_user) OR c.relforcerowsecurity)
  ) THEN
    RAISE EXCEPTION 'SECURITY DEFINER owner must bypass RLS or own each referenced app table without FORCE ROW LEVEL SECURITY';
  END IF;

  -- Supabase grants its postgres admin role permission to manage Storage RLS
  -- policies without owning storage.objects. The helper itself is deliberately
  -- owned by postgres so its bounded metadata lookup can read app tables whose
  -- RLS policies are scoped to proofpilot_runtime.
  SELECT p.proowner INTO helper_owner
  FROM pg_proc p
  WHERE p.oid = to_regprocedure('public.proofpilot_storage_path_authorized(text,text)');
  IF helper_owner IS NOT NULL AND helper_owner <> (SELECT oid FROM pg_roles WHERE rolname = 'postgres') THEN
    RAISE EXCEPTION 'Existing Storage authorization helper must be owned by postgres before replacement';
  END IF;

  SELECT p.proowner INTO legacy_helper_owner
  FROM pg_proc p
  WHERE p.oid = to_regprocedure('public.proofpilot_storage_path_authorized(text,uuid,boolean)');
  IF legacy_helper_owner IS NOT NULL AND legacy_helper_owner <> (SELECT oid FROM pg_roles WHERE rolname = 'postgres') THEN
    RAISE EXCEPTION 'Legacy Storage authorization helper is not owned by postgres; review and retire it separately';
  END IF;

  -- Refuse unexpected policies before changing any policy or function. The
  -- surrounding transaction also makes all known-policy replacements atomic.
  IF EXISTS (
    SELECT 1 FROM pg_policy p
    WHERE p.polrelid = 'storage.objects'::regclass
      AND p.polname NOT IN (
        'workspace members can read ProofPilot evidence',
        'users can upload evidence into their workspace path',
        'users can remove their own evidence objects',
        'proofpilot_evidence_member_read',
        'proofpilot_evidence_pending_reconcile',
        'proofpilot_evidence_member_upload',
        'proofpilot_evidence_pending_upload',
        'proofpilot_evidence_owner_delete'
      )
      AND (
        0::oid = ANY(p.polroles)
        OR EXISTS (
          SELECT 1 FROM pg_catalog.unnest(p.polroles) AS policy_role(role_oid)
          WHERE policy_role.role_oid <> 0
            AND (
              pg_catalog.pg_has_role('anon', policy_role.role_oid, 'USAGE')
              OR pg_catalog.pg_has_role('authenticated', policy_role.role_oid, 'USAGE')
            )
        )
      )
  ) THEN
    RAISE EXCEPTION 'Unexpected anon/authenticated Storage policy remains; review it before continuing';
  END IF;
END $$;

DROP POLICY IF EXISTS "workspace members can read ProofPilot evidence" ON storage.objects;
DROP POLICY IF EXISTS "users can upload evidence into their workspace path" ON storage.objects;
DROP POLICY IF EXISTS "users can remove their own evidence objects" ON storage.objects;
DROP POLICY IF EXISTS proofpilot_evidence_member_read ON storage.objects;
DROP POLICY IF EXISTS proofpilot_evidence_pending_reconcile ON storage.objects;
DROP POLICY IF EXISTS proofpilot_evidence_member_upload ON storage.objects;
DROP POLICY IF EXISTS proofpilot_evidence_pending_upload ON storage.objects;
DROP POLICY IF EXISTS proofpilot_evidence_owner_delete ON storage.objects;

-- Retire the earlier helper signature after its named policies are removed.
-- No CASCADE is used: an unexpected dependency stops the script for review.
DROP FUNCTION IF EXISTS public.proofpilot_storage_path_authorized(text, uuid, boolean);

CREATE OR REPLACE FUNCTION public.proofpilot_storage_path_authorized(_name text, _operation text)
RETURNS boolean
LANGUAGE sql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
SET row_security = off
AS $$
  SELECT _operation IN ('READ', 'UPLOAD', 'RECONCILE') AND EXISTS (
    SELECT 1
    FROM public."Evidence" e
    JOIN public."Submission" s ON s."id" = e."submissionId"
    JOIN public."Task" t ON t."id" = s."taskId"
    JOIN public."WorkspaceMember" wm ON wm."workspaceId" = t."workspaceId"
    WHERE e."storagePath" = _name
      AND t."workspaceId"::text = pg_catalog.split_part(_name, '/', 1)
      AND t."id"::text = pg_catalog.split_part(_name, '/', 2)
      AND e."uploadedByUserId"::text = pg_catalog.split_part(_name, '/', 3)
      AND wm."userId" = (SELECT auth.uid())
      AND wm."disabledAt" IS NULL
      AND (
        (_operation = 'READ' AND e."uploadStatus" = 'STORED')
        OR (_operation = 'RECONCILE' AND e."uploadStatus" = 'PENDING'
          AND e."uploadedByUserId" = (SELECT auth.uid()))
        OR (_operation = 'UPLOAD' AND e."uploadStatus" = 'PENDING'
          AND e."uploadedByUserId" = (SELECT auth.uid())
          AND pg_catalog.split_part(_name, '/', 4) = e."uploadLeaseToken"::text
          AND e."uploadLeaseToken" IS NOT NULL
          AND e."uploadLeaseExpiresAt" > timezone('UTC', clock_timestamp())
          AND t."archivedAt" IS NULL
          AND t."status" IN ('DRAFT', 'IN_PROGRESS', 'NEEDS_CHANGES'))
      )
  )
$$;

REVOKE ALL ON FUNCTION public.proofpilot_storage_path_authorized(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.proofpilot_storage_path_authorized(text, text) TO authenticated;

DO $$
DECLARE function_owner oid;
BEGIN
  SELECT p.proowner INTO function_owner
  FROM pg_proc p WHERE p.oid = 'public.proofpilot_storage_path_authorized(text,text)'::regprocedure;
  IF function_owner IS NULL OR function_owner <> (SELECT oid FROM pg_roles WHERE rolname = 'postgres')
     OR NOT EXISTS (
       SELECT 1 FROM pg_proc p
       WHERE p.oid = 'public.proofpilot_storage_path_authorized(text,text)'::regprocedure
         AND p.prosecdef
         AND p.proconfig @> ARRAY['search_path=pg_catalog, pg_temp', 'row_security=off']
     )
     OR has_function_privilege('anon', 'public.proofpilot_storage_path_authorized(text,text)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.proofpilot_storage_path_authorized(text,text)', 'EXECUTE')
     OR EXISTS (
       SELECT 1 FROM aclexplode(COALESCE(
         (SELECT p.proacl FROM pg_proc p WHERE p.oid = 'public.proofpilot_storage_path_authorized(text,text)'::regprocedure),
         acldefault('f', function_owner)
       )) a WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE'
     ) THEN
    RAISE EXCEPTION 'Storage SECURITY DEFINER helper must be postgres-owned, fixed-path, callable by authenticated only, and not PUBLIC executable';
  END IF;
END $$;

CREATE POLICY proofpilot_evidence_member_read ON storage.objects
FOR SELECT TO authenticated
USING (
  bucket_id = 'proofpilot-evidence'
  AND public.proofpilot_storage_path_authorized(name, 'READ')
);

CREATE POLICY proofpilot_evidence_pending_reconcile ON storage.objects
FOR SELECT TO authenticated
USING (
  bucket_id = 'proofpilot-evidence'
  AND public.proofpilot_storage_path_authorized(name, 'RECONCILE')
);

CREATE POLICY proofpilot_evidence_pending_upload ON storage.objects
FOR INSERT TO authenticated
WITH CHECK (
  bucket_id = 'proofpilot-evidence'
  AND public.proofpilot_storage_path_authorized(name, 'UPLOAD')
);

-- Intentionally no Storage DELETE, UPDATE, public, or general direct-upload
-- policy. PENDING objects are readable only by their uploader through the
-- reconciliation policy; ordinary workspace reads require STORED evidence.

COMMIT;
