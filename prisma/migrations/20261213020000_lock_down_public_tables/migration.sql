-- Deny direct Supabase Data API access to application tables. The server uses
-- Prisma with a server-only PostgreSQL connection and applies workspace checks
-- in every query. Table ownership is not exposed to browser clients.
DO $$
DECLARE table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'User', 'Workspace', 'WorkspaceMember', 'Task', 'AcceptanceCriterion',
    'Submission', 'Evidence', 'CriterionEvidence', 'VerificationRun',
    'CriterionResult', 'ResultEvidence', 'Review', 'AuditEvent'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC', table_name);
  END LOOP;
END $$;

-- Supabase roles exist on hosted projects; this keeps local PostgreSQL
-- migration validation possible when those roles are absent.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON TABLE public."User", public."Workspace", public."WorkspaceMember",
      public."Task", public."AcceptanceCriterion", public."Submission", public."Evidence",
      public."CriterionEvidence", public."VerificationRun", public."CriterionResult",
      public."ResultEvidence", public."Review", public."AuditEvent" FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON TABLE public."User", public."Workspace", public."WorkspaceMember",
      public."Task", public."AcceptanceCriterion", public."Submission", public."Evidence",
      public."CriterionEvidence", public."VerificationRun", public."CriterionResult",
      public."ResultEvidence", public."Review", public."AuditEvent" FROM authenticated;
  END IF;
END $$;
