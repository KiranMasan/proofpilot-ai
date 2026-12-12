-- Apply only after creating a private bucket named proofpilot-evidence (or the
-- configured SUPABASE_STORAGE_BUCKET) and applying the Prisma schema migrations.
-- This policy allows authenticated workspace members to read objects and lets
-- each user create only objects whose path's third segment is their auth UID.
-- The server still checks task/workspace authorization before creating records.

CREATE OR REPLACE FUNCTION public.proofpilot_is_workspace_member(_workspace_id text, _user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public."WorkspaceMember" member
    WHERE member."workspaceId"::text = _workspace_id
      AND member."userId" = _user_id
      AND member."disabledAt" IS NULL
  );
$$;
REVOKE ALL ON FUNCTION public.proofpilot_is_workspace_member(text, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.proofpilot_is_workspace_member(text, uuid) TO authenticated;

CREATE POLICY "workspace members can read ProofPilot evidence"
ON storage.objects FOR SELECT TO authenticated
USING (
  bucket_id = 'proofpilot-evidence'
  AND public.proofpilot_is_workspace_member(split_part(name, '/', 1), auth.uid())
);

CREATE POLICY "users can upload evidence into their workspace path"
ON storage.objects FOR INSERT TO authenticated
WITH CHECK (
  bucket_id = 'proofpilot-evidence'
  AND split_part(name, '/', 3) = auth.uid()::text
  AND public.proofpilot_is_workspace_member(split_part(name, '/', 1), auth.uid())
);

CREATE POLICY "users can remove their own evidence objects"
ON storage.objects FOR DELETE TO authenticated
USING (
  bucket_id = 'proofpilot-evidence'
  AND split_part(name, '/', 3) = auth.uid()::text
);

-- No public URL or UPDATE/upsert policy is provided. Keep this bucket private.
