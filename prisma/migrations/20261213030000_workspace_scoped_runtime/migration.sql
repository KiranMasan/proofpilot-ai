-- Prisma Migrate does not wrap migration.sql in a transaction by default.
-- Keep every preflight, grant, policy, trigger, and index change atomic.
BEGIN;

-- Additive tenant RLS for the dedicated runtime role. The role is intentionally
-- provisioned out-of-band by the owner after reviewing its permissions. This
-- migration refuses to run unless it exists and is non-privileged.
DO $$
DECLARE
  runtime_role record;
  migration_executor record;
  expected_helper_names text[] := ARRAY[
    'proofpilot_current_user_id', 'proofpilot_is_workspace_member',
    'proofpilot_is_workspace_creator', 'proofpilot_can_access_task',
    'proofpilot_can_access_submission', 'proofpilot_can_access_criterion',
    'proofpilot_can_access_evidence', 'proofpilot_can_access_run',
    'proofpilot_can_access_result', 'proofpilot_validate_criterion_evidence',
    'proofpilot_validate_criterion_result', 'proofpilot_validate_result_evidence',
    'proofpilot_validate_review_links', 'proofpilot_validate_audit_task',
    'proofpilot_validate_evidence_transition'
  ];
  expected_helper_signatures text[] := ARRAY[
    'public.proofpilot_current_user_id()',
    'public.proofpilot_is_workspace_member(uuid)',
    'public.proofpilot_is_workspace_creator(uuid)',
    'public.proofpilot_can_access_task(uuid)',
    'public.proofpilot_can_access_submission(uuid)',
    'public.proofpilot_can_access_criterion(uuid)',
    'public.proofpilot_can_access_evidence(uuid)',
    'public.proofpilot_can_access_run(uuid)',
    'public.proofpilot_can_access_result(uuid)',
    'public.proofpilot_validate_criterion_evidence()',
    'public.proofpilot_validate_criterion_result()',
    'public.proofpilot_validate_result_evidence()',
    'public.proofpilot_validate_review_links()',
    'public.proofpilot_validate_audit_task()',
    'public.proofpilot_validate_evidence_transition()'
  ];
  app_tables text[] := ARRAY[
    'User', 'Workspace', 'WorkspaceMember', 'Task', 'AcceptanceCriterion',
    'Submission', 'Evidence', 'CriterionEvidence', 'VerificationRun',
    'CriterionResult', 'ResultEvidence', 'Review', 'AuditEvent'
  ];
BEGIN
  SELECT r.oid, r.rolsuper INTO migration_executor
  FROM pg_roles r WHERE r.rolname = current_user;
  SELECT r.oid, r.rolsuper, r.rolbypassrls, r.rolcreatedb, r.rolcreaterole,
         r.rolreplication, r.rolcanlogin, r.rolinherit
    INTO runtime_role
    FROM pg_roles r WHERE r.rolname = 'proofpilot_runtime';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Create the reviewed proofpilot_runtime login role before applying this migration';
  END IF;
  IF runtime_role.rolsuper OR runtime_role.rolbypassrls OR runtime_role.rolcreatedb
     OR runtime_role.rolcreaterole OR runtime_role.rolreplication OR NOT runtime_role.rolcanlogin
     OR runtime_role.rolinherit THEN
    RAISE EXCEPTION 'proofpilot_runtime must be LOGIN, NOINHERIT, NOSUPERUSER, NOBYPASSRLS, NOCREATEDB, NOCREATEROLE, and NOREPLICATION';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_auth_members m
    WHERE m.member = (SELECT oid FROM pg_roles WHERE rolname = 'proofpilot_runtime')
       OR m.roleid = (SELECT oid FROM pg_roles WHERE rolname = 'proofpilot_runtime')
  ) THEN
    RAISE EXCEPTION 'proofpilot_runtime must have no role memberships';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_database d WHERE d.datdba = runtime_role.oid
  ) THEN
    RAISE EXCEPTION 'proofpilot_runtime must not own any database in this project';
  END IF;
  IF has_database_privilege(runtime_role.oid, current_database(), 'CREATE') THEN
    RAISE EXCEPTION 'proofpilot_runtime must not have effective CREATE privilege on the application database';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_namespace n
    WHERE n.nspname NOT IN ('pg_catalog', 'information_schema')
      AND (n.nspowner = runtime_role.oid OR has_schema_privilege(runtime_role.oid, n.oid, 'CREATE'))
  ) THEN
    RAISE EXCEPTION 'proofpilot_runtime must not own schemas or have effective CREATE on any application schema';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_shdepend sd
    WHERE sd.refclassid = 'pg_authid'::regclass
      AND sd.refobjid = runtime_role.oid
      AND sd.deptype = 'o'
      AND sd.dbid = (SELECT d.oid FROM pg_database d WHERE d.datname = current_database())
  ) THEN
    RAISE EXCEPTION 'proofpilot_runtime must not own database-local objects';
  END IF;
  IF EXISTS (
    SELECT 1 FROM unnest(app_tables) AS t(table_name)
    LEFT JOIN pg_class c ON c.oid = to_regclass(format('public.%I', t.table_name))
    WHERE c.oid IS NULL OR NOT c.relrowsecurity
  ) THEN
    RAISE EXCEPTION 'RLS must already be enabled on every application table by the preceding migration';
  END IF;
  IF migration_executor.rolsuper THEN
    RAISE EXCEPTION
      'Migration executor must not be a superuser; SECURITY DEFINER helpers must not be superuser-owned';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM unnest(app_tables) AS t(table_name)
    JOIN pg_class c
      ON c.oid = to_regclass(format('public.%I', t.table_name))
    WHERE c.relowner <> migration_executor.oid
       OR c.relforcerowsecurity
  ) THEN
    RAISE EXCEPTION
      'Migration executor must own every application table without FORCE ROW LEVEL SECURITY';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_proc p WHERE p.proname = ANY(expected_helper_names)) THEN
    RAISE EXCEPTION 'A ProofPilot helper name already exists in a schema; inspect and reconcile it before applying, this migration never replaces existing functions';
  END IF;
  IF EXISTS (
    SELECT 1 FROM unnest(app_tables) AS t(table_name)
    JOIN pg_class c ON c.oid = to_regclass(format('public.%I', t.table_name))
    WHERE has_table_privilege(runtime_role.oid, c.oid, 'DELETE')
       OR has_table_privilege(runtime_role.oid, c.oid, 'TRUNCATE')
       OR has_table_privilege(runtime_role.oid, c.oid, 'REFERENCES')
       OR has_table_privilege(runtime_role.oid, c.oid, 'TRIGGER')
  ) THEN
    RAISE EXCEPTION 'proofpilot_runtime has effective destructive or DDL-related table privileges before grants';
  END IF;
  IF EXISTS (
    SELECT 1
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind = 'S'
      AND (
        has_sequence_privilege(runtime_role.oid, c.oid, 'USAGE')
        OR has_sequence_privilege(runtime_role.oid, c.oid, 'SELECT')
        OR has_sequence_privilege(runtime_role.oid, c.oid, 'UPDATE')
      )
  ) THEN
    RAISE EXCEPTION 'proofpilot_runtime must have no effective privileges on public sequences';
  END IF;
  IF EXISTS (
    SELECT 1 FROM unnest(app_tables) AS t(table_name)
    JOIN pg_class c ON c.oid = to_regclass(format('public.%I', t.table_name))
    WHERE EXISTS (
      SELECT 1 FROM aclexplode(COALESCE(c.relacl, acldefault('r', c.relowner))) a
      WHERE a.grantee = 0 AND a.privilege_type IN ('SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER')
    )
  ) THEN
    RAISE EXCEPTION 'PUBLIC still has application-table privileges; apply the preceding lockdown and reconcile grants';
  END IF;
  IF EXISTS (
    SELECT 1 FROM unnest(app_tables) AS t(table_name)
    JOIN pg_class c ON c.oid = to_regclass(format('public.%I', t.table_name))
    WHERE EXISTS (
      SELECT 1 FROM pg_roles r
      WHERE r.rolname IN ('anon','authenticated')
        AND (
          has_table_privilege(r.oid, c.oid, 'SELECT')
          OR has_table_privilege(r.oid, c.oid, 'INSERT')
          OR has_table_privilege(r.oid, c.oid, 'UPDATE')
          OR has_table_privilege(r.oid, c.oid, 'DELETE')
      )
    )
  ) THEN
    RAISE EXCEPTION 'anon/authenticated still have application-table privileges; direct Data API access must remain denied';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname NOT IN ('pg_catalog', 'information_schema')
      AND has_schema_privilege(runtime_role.oid, n.oid, 'USAGE')
      AND p.prosecdef
      AND has_function_privilege(runtime_role.oid, p.oid, 'EXECUTE')
      AND p.oid NOT IN (
        SELECT to_regprocedure(expected.signature)::oid
        FROM unnest(ARRAY[
          'public.proofpilot_is_workspace_member(uuid)',
          'public.proofpilot_is_workspace_creator(uuid)',
          'public.proofpilot_can_access_task(uuid)',
          'public.proofpilot_can_access_submission(uuid)',
          'public.proofpilot_can_access_criterion(uuid)',
          'public.proofpilot_can_access_evidence(uuid)',
          'public.proofpilot_can_access_run(uuid)',
          'public.proofpilot_can_access_result(uuid)'
        ]) AS expected(signature)
        WHERE to_regprocedure(expected.signature) IS NOT NULL
      )
  ) THEN
    RAISE EXCEPTION 'proofpilot_runtime can execute an unreviewed SECURITY DEFINER function in an accessible schema';
  END IF;

  -- Reserved policy names must never be attached to a different table.
  -- Check all policies, regardless of their current role targets.
  IF EXISTS (
    SELECT 1
    FROM pg_policy p
    JOIN pg_class c ON c.oid = p.polrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    JOIN (
      SELECT *
      FROM (VALUES
        ('User','proofpilot_runtime_user_select'),
        ('User','proofpilot_runtime_user_insert'),
        ('User','proofpilot_runtime_user_update'),
        ('Workspace','proofpilot_runtime_workspace_select'),
        ('Workspace','proofpilot_runtime_workspace_insert'),
        ('WorkspaceMember','proofpilot_runtime_member_select'),
        ('WorkspaceMember','proofpilot_runtime_member_insert'),
        ('Task','proofpilot_runtime_task_select'),
        ('Task','proofpilot_runtime_task_insert'),
        ('Task','proofpilot_runtime_task_update'),
        ('AcceptanceCriterion','proofpilot_runtime_criterion_select'),
        ('AcceptanceCriterion','proofpilot_runtime_criterion_insert'),
        ('Submission','proofpilot_runtime_submission_select'),
        ('Submission','proofpilot_runtime_submission_insert'),
        ('Evidence','proofpilot_runtime_evidence_select'),
        ('Evidence','proofpilot_runtime_evidence_insert'),
        ('Evidence','proofpilot_runtime_evidence_update'),
        ('CriterionEvidence','proofpilot_runtime_criterion_evidence_select'),
        ('CriterionEvidence','proofpilot_runtime_criterion_evidence_insert'),
        ('VerificationRun','proofpilot_runtime_run_select'),
        ('VerificationRun','proofpilot_runtime_run_insert'),
        ('VerificationRun','proofpilot_runtime_run_update'),
        ('CriterionResult','proofpilot_runtime_result_select'),
        ('CriterionResult','proofpilot_runtime_result_insert'),
        ('ResultEvidence','proofpilot_runtime_result_evidence_select'),
        ('ResultEvidence','proofpilot_runtime_result_evidence_insert'),
        ('Review','proofpilot_runtime_review_select'),
        ('Review','proofpilot_runtime_review_insert'),
        ('AuditEvent','proofpilot_runtime_audit_select'),
        ('AuditEvent','proofpilot_runtime_audit_insert')
      ) AS expected(table_name, policy_name)
    ) expected
      ON expected.policy_name = p.polname
    WHERE n.nspname = 'public'
      AND c.relname <> expected.table_name
  ) THEN
    RAISE EXCEPTION
      'A reserved ProofPilot policy name exists on an unexpected table; reconcile it before migration';
  END IF;
END $$;

CREATE FUNCTION public.proofpilot_current_user_id()
RETURNS uuid
LANGUAGE sql STABLE SECURITY INVOKER
SET search_path = pg_catalog
AS $$
  SELECT nullif(pg_catalog.current_setting('app.user_id', true), '')::uuid
$$;

CREATE FUNCTION public.proofpilot_is_workspace_member(_workspace_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
SET row_security = off
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public."WorkspaceMember" wm
    WHERE wm."workspaceId" = _workspace_id
      AND wm."userId" = public.proofpilot_current_user_id()
      AND wm."disabledAt" IS NULL
  )
$$;

CREATE FUNCTION public.proofpilot_is_workspace_creator(_workspace_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
SET row_security = off
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public."Workspace" w
    WHERE w."id" = _workspace_id AND w."createdByUserId" = public.proofpilot_current_user_id()
  )
$$;

CREATE FUNCTION public.proofpilot_can_access_task(_task_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
SET row_security = off
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public."Task" t
    WHERE t."id" = _task_id AND public.proofpilot_is_workspace_member(t."workspaceId")
  )
$$;

CREATE FUNCTION public.proofpilot_can_access_submission(_submission_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
SET row_security = off
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public."Submission" s
    WHERE s."id" = _submission_id AND public.proofpilot_can_access_task(s."taskId")
  )
$$;

CREATE FUNCTION public.proofpilot_can_access_criterion(_criterion_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
SET row_security = off
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public."AcceptanceCriterion" c
    WHERE c."id" = _criterion_id AND public.proofpilot_can_access_task(c."taskId")
  )
$$;

CREATE FUNCTION public.proofpilot_can_access_evidence(_evidence_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
SET row_security = off
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public."Evidence" e
    WHERE e."id" = _evidence_id AND public.proofpilot_can_access_submission(e."submissionId")
  )
$$;

CREATE FUNCTION public.proofpilot_can_access_run(_run_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
SET row_security = off
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public."VerificationRun" r
    WHERE r."id" = _run_id AND public.proofpilot_can_access_submission(r."submissionId")
  )
$$;

CREATE FUNCTION public.proofpilot_can_access_result(_result_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
SET row_security = off
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public."CriterionResult" r
    WHERE r."id" = _result_id AND public.proofpilot_can_access_run(r."verificationRunId")
  )
$$;

REVOKE ALL ON FUNCTION public.proofpilot_current_user_id() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.proofpilot_is_workspace_member(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.proofpilot_is_workspace_creator(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.proofpilot_can_access_task(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.proofpilot_can_access_submission(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.proofpilot_can_access_criterion(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.proofpilot_can_access_evidence(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.proofpilot_can_access_run(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.proofpilot_can_access_result(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.proofpilot_current_user_id() TO proofpilot_runtime;
GRANT EXECUTE ON FUNCTION public.proofpilot_is_workspace_member(uuid) TO proofpilot_runtime;
GRANT EXECUTE ON FUNCTION public.proofpilot_is_workspace_creator(uuid) TO proofpilot_runtime;
GRANT EXECUTE ON FUNCTION public.proofpilot_can_access_task(uuid) TO proofpilot_runtime;
GRANT EXECUTE ON FUNCTION public.proofpilot_can_access_submission(uuid) TO proofpilot_runtime;
GRANT EXECUTE ON FUNCTION public.proofpilot_can_access_criterion(uuid) TO proofpilot_runtime;
GRANT EXECUTE ON FUNCTION public.proofpilot_can_access_evidence(uuid) TO proofpilot_runtime;
GRANT EXECUTE ON FUNCTION public.proofpilot_can_access_run(uuid) TO proofpilot_runtime;
GRANT EXECUTE ON FUNCTION public.proofpilot_can_access_result(uuid) TO proofpilot_runtime;


-- The runtime role needs schema visibility, but never schema creation.
-- The preflight must already establish that it has no effective CREATE.
GRANT USAGE ON SCHEMA public TO proofpilot_runtime;

-- Reset direct table and column privileges for the dedicated runtime role.
-- The exact application privileges are granted immediately below.
REVOKE ALL PRIVILEGES ON TABLE
  public."User",
  public."Workspace",
  public."WorkspaceMember",
  public."Task",
  public."AcceptanceCriterion",
  public."Submission",
  public."Evidence",
  public."CriterionEvidence",
  public."VerificationRun",
  public."CriterionResult",
  public."ResultEvidence",
  public."Review",
  public."AuditEvent"
FROM proofpilot_runtime;

-- Table-level REVOKE does not remove separate column-level grants.
DO $$
DECLARE
  table_name text;
  column_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'User', 'Workspace', 'WorkspaceMember', 'Task',
    'AcceptanceCriterion', 'Submission', 'Evidence',
    'CriterionEvidence', 'VerificationRun', 'CriterionResult',
    'ResultEvidence', 'Review', 'AuditEvent'
  ] LOOP
    FOR column_name IN
      SELECT a.attname
      FROM pg_attribute a
      WHERE a.attrelid = format('public.%I', table_name)::regclass
        AND a.attnum > 0
        AND NOT a.attisdropped
    LOOP
      EXECUTE format(
        'REVOKE SELECT (%1$I), INSERT (%1$I), UPDATE (%1$I), REFERENCES (%1$I) ON TABLE public.%2$I FROM proofpilot_runtime',
        column_name,
        table_name
      );
    END LOOP;
  END LOOP;
END $$;

-- Grant only the table and column operations used by the application.
GRANT SELECT, INSERT ON public."User", public."Task", public."VerificationRun" TO proofpilot_runtime;
GRANT SELECT, INSERT ON public."Workspace", public."WorkspaceMember",
  public."AcceptanceCriterion", public."Submission", public."CriterionEvidence",
  public."CriterionResult", public."ResultEvidence", public."Review",
  public."AuditEvent" TO proofpilot_runtime;
GRANT SELECT, INSERT ON public."Evidence" TO proofpilot_runtime;

GRANT UPDATE ("email", "displayName", "updatedAt") ON public."User" TO proofpilot_runtime;
GRANT UPDATE ( "title", "description", "objective", "status", "priority", "dueDate", "currentRevision", "archivedAt", "updatedAt" ) ON public."Task" TO proofpilot_runtime;
GRANT UPDATE ("status", "summary", "errorCode", "completedAt") ON public."VerificationRun" TO proofpilot_runtime;
GRANT UPDATE ("uploadStatus", "extractionStatus", "extractedText") ON public."Evidence" TO proofpilot_runtime;

-- Verify service_role has no effective application-table privileges,
-- does not own application tables, and cannot assume an owner role.
DO $$
DECLARE
  service_role_oid oid;
  table_name text;
  table_oid oid;
  table_owner_oid oid;
BEGIN
  SELECT oid
    INTO service_role_oid
    FROM pg_roles
   WHERE rolname = 'service_role';

  IF service_role_oid IS NOT NULL THEN
    FOREACH table_name IN ARRAY ARRAY[
      'User', 'Workspace', 'WorkspaceMember', 'Task', 'AcceptanceCriterion',
      'Submission', 'Evidence', 'CriterionEvidence', 'VerificationRun',
      'CriterionResult', 'ResultEvidence', 'Review', 'AuditEvent'
    ] LOOP

      SELECT c.oid, c.relowner
        INTO table_oid, table_owner_oid
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public'
         AND c.relname = table_name
         AND c.relkind IN ('r', 'p');

      IF NOT FOUND THEN
        RAISE EXCEPTION
          'Expected application table public.% does not exist',
          table_name;
      END IF;

      -- Ownership cannot be neutralized by REVOKE.
      IF table_owner_oid = service_role_oid
         OR pg_has_role(
              service_role_oid,
              table_owner_oid,
              'MEMBER'
            ) THEN
        RAISE EXCEPTION
          'Supabase service_role owns application table % or can assume its owner role',
          table_name;
      END IF;

      -- Verify all relevant table-level privileges are absent.
      IF has_table_privilege(service_role_oid, table_oid, 'SELECT')
         OR has_table_privilege(service_role_oid, table_oid, 'INSERT')
         OR has_table_privilege(service_role_oid, table_oid, 'UPDATE')
         OR has_table_privilege(service_role_oid, table_oid, 'DELETE')
         OR has_table_privilege(service_role_oid, table_oid, 'TRUNCATE')
         OR has_table_privilege(service_role_oid, table_oid, 'REFERENCES')
         OR has_table_privilege(service_role_oid, table_oid, 'TRIGGER') THEN
        RAISE EXCEPTION
          'Supabase service_role retains effective privileges on application table % despite bypassing RLS',
          table_name;
      END IF;

    END LOOP;
  END IF;
END $$;


-- Verify the runtime role has no table-wide UPDATE permissions and cannot
-- modify protected identity, ownership, relationship, or file metadata.
DO $$
DECLARE
  runtime_oid oid := (
    SELECT oid FROM pg_roles WHERE rolname = 'proofpilot_runtime'
  );
BEGIN

  -- No table-wide UPDATE and no protected-column UPDATE.
  IF has_table_privilege(runtime_oid, 'public."User"'::regclass, 'UPDATE')
     OR has_table_privilege(runtime_oid, 'public."Task"'::regclass, 'UPDATE')
     OR has_table_privilege(runtime_oid, 'public."VerificationRun"'::regclass, 'UPDATE')
     OR has_table_privilege(runtime_oid, 'public."Evidence"'::regclass, 'UPDATE')

     OR has_column_privilege(runtime_oid, 'public."User"'::regclass, 'id', 'UPDATE')
     OR has_column_privilege(runtime_oid, 'public."User"'::regclass, 'createdAt', 'UPDATE')

     OR has_column_privilege(runtime_oid, 'public."Task"'::regclass, 'workspaceId', 'UPDATE')
     OR has_column_privilege(runtime_oid, 'public."Task"'::regclass, 'createdByUserId', 'UPDATE')
     OR has_column_privilege(runtime_oid, 'public."Task"'::regclass, 'assigneeUserId', 'UPDATE')

     OR has_column_privilege(runtime_oid, 'public."VerificationRun"'::regclass, 'submissionId', 'UPDATE')
     OR has_column_privilege(runtime_oid, 'public."VerificationRun"'::regclass, 'provider', 'UPDATE')
     OR has_column_privilege(runtime_oid, 'public."VerificationRun"'::regclass, 'model', 'UPDATE')
     OR has_column_privilege(runtime_oid, 'public."VerificationRun"'::regclass, 'mode', 'UPDATE')
     OR has_column_privilege(runtime_oid, 'public."VerificationRun"'::regclass, 'schemaVersion', 'UPDATE')
     OR has_column_privilege(runtime_oid, 'public."VerificationRun"'::regclass, 'promptVersion', 'UPDATE')
     OR has_column_privilege(runtime_oid, 'public."VerificationRun"'::regclass, 'startedAt', 'UPDATE')

     OR has_column_privilege(runtime_oid, 'public."Evidence"'::regclass, 'id', 'UPDATE')
     OR has_column_privilege(runtime_oid, 'public."Evidence"'::regclass, 'submissionId', 'UPDATE')
     OR has_column_privilege(runtime_oid, 'public."Evidence"'::regclass, 'uploadedByUserId', 'UPDATE')
     OR has_column_privilege(runtime_oid, 'public."Evidence"'::regclass, 'storagePath', 'UPDATE')
     OR has_column_privilege(runtime_oid, 'public."Evidence"'::regclass, 'fileName', 'UPDATE')
     OR has_column_privilege(runtime_oid, 'public."Evidence"'::regclass, 'mimeType', 'UPDATE')
     OR has_column_privilege(runtime_oid, 'public."Evidence"'::regclass, 'fileSize', 'UPDATE')
     OR has_column_privilege(runtime_oid, 'public."Evidence"'::regclass, 'sha256', 'UPDATE')
     OR has_column_privilege(runtime_oid, 'public."Evidence"'::regclass, 'uploadedAt', 'UPDATE')
  THEN
    RAISE EXCEPTION
      'proofpilot_runtime has table-wide UPDATE or can change protected identity/relationship/file metadata fields';
  END IF;


   -- Verify every required table-level SELECT/INSERT grant.
  -- Verify every intended narrow UPDATE column grant.
  IF
     -- User
     NOT has_table_privilege(runtime_oid, 'public."User"'::regclass, 'SELECT')
     OR NOT has_table_privilege(runtime_oid, 'public."User"'::regclass, 'INSERT')
     OR NOT has_column_privilege(runtime_oid, 'public."User"'::regclass, 'email', 'UPDATE')
     OR NOT has_column_privilege(runtime_oid, 'public."User"'::regclass, 'displayName', 'UPDATE')
     OR NOT has_column_privilege(runtime_oid, 'public."User"'::regclass, 'updatedAt', 'UPDATE')

     -- Task
     OR NOT has_table_privilege(runtime_oid, 'public."Task"'::regclass, 'SELECT')
     OR NOT has_table_privilege(runtime_oid, 'public."Task"'::regclass, 'INSERT')
     OR NOT has_column_privilege(runtime_oid, 'public."Task"'::regclass, 'title', 'UPDATE')
     OR NOT has_column_privilege(runtime_oid, 'public."Task"'::regclass, 'description', 'UPDATE')
     OR NOT has_column_privilege(runtime_oid, 'public."Task"'::regclass, 'objective', 'UPDATE')
     OR NOT has_column_privilege(runtime_oid, 'public."Task"'::regclass, 'status', 'UPDATE')
     OR NOT has_column_privilege(runtime_oid, 'public."Task"'::regclass, 'priority', 'UPDATE')
     OR NOT has_column_privilege(runtime_oid, 'public."Task"'::regclass, 'dueDate', 'UPDATE')
     OR NOT has_column_privilege(runtime_oid, 'public."Task"'::regclass, 'currentRevision', 'UPDATE')
     OR NOT has_column_privilege(runtime_oid, 'public."Task"'::regclass, 'archivedAt', 'UPDATE')
     OR NOT has_column_privilege(runtime_oid, 'public."Task"'::regclass, 'updatedAt', 'UPDATE')

     -- VerificationRun
     OR NOT has_table_privilege(runtime_oid, 'public."VerificationRun"'::regclass, 'SELECT')
     OR NOT has_table_privilege(runtime_oid, 'public."VerificationRun"'::regclass, 'INSERT')
     OR NOT has_column_privilege(runtime_oid, 'public."VerificationRun"'::regclass, 'status', 'UPDATE')
     OR NOT has_column_privilege(runtime_oid, 'public."VerificationRun"'::regclass, 'summary', 'UPDATE')
     OR NOT has_column_privilege(runtime_oid, 'public."VerificationRun"'::regclass, 'errorCode', 'UPDATE')
     OR NOT has_column_privilege(runtime_oid, 'public."VerificationRun"'::regclass, 'completedAt', 'UPDATE')

     -- Other application tables
     OR NOT has_table_privilege(runtime_oid, 'public."Workspace"'::regclass, 'SELECT')
     OR NOT has_table_privilege(runtime_oid, 'public."Workspace"'::regclass, 'INSERT')
     OR NOT has_table_privilege(runtime_oid, 'public."WorkspaceMember"'::regclass, 'SELECT')
     OR NOT has_table_privilege(runtime_oid, 'public."WorkspaceMember"'::regclass, 'INSERT')
     OR NOT has_table_privilege(runtime_oid, 'public."AcceptanceCriterion"'::regclass, 'SELECT')
     OR NOT has_table_privilege(runtime_oid, 'public."AcceptanceCriterion"'::regclass, 'INSERT')
     OR NOT has_table_privilege(runtime_oid, 'public."Submission"'::regclass, 'SELECT')
     OR NOT has_table_privilege(runtime_oid, 'public."Submission"'::regclass, 'INSERT')
     OR NOT has_table_privilege(runtime_oid, 'public."CriterionEvidence"'::regclass, 'SELECT')
     OR NOT has_table_privilege(runtime_oid, 'public."CriterionEvidence"'::regclass, 'INSERT')
     OR NOT has_table_privilege(runtime_oid, 'public."CriterionResult"'::regclass, 'SELECT')
     OR NOT has_table_privilege(runtime_oid, 'public."CriterionResult"'::regclass, 'INSERT')
     OR NOT has_table_privilege(runtime_oid, 'public."ResultEvidence"'::regclass, 'SELECT')
     OR NOT has_table_privilege(runtime_oid, 'public."ResultEvidence"'::regclass, 'INSERT')
     OR NOT has_table_privilege(runtime_oid, 'public."Review"'::regclass, 'SELECT')
     OR NOT has_table_privilege(runtime_oid, 'public."Review"'::regclass, 'INSERT')
     OR NOT has_table_privilege(runtime_oid, 'public."AuditEvent"'::regclass, 'SELECT')
     OR NOT has_table_privilege(runtime_oid, 'public."AuditEvent"'::regclass, 'INSERT')

     -- Evidence
     OR NOT has_table_privilege(runtime_oid, 'public."Evidence"'::regclass, 'SELECT')
     OR NOT has_table_privilege(runtime_oid, 'public."Evidence"'::regclass, 'INSERT')
     OR NOT has_column_privilege(runtime_oid, 'public."Evidence"'::regclass, 'uploadStatus', 'UPDATE')
     OR NOT has_column_privilege(runtime_oid, 'public."Evidence"'::regclass, 'extractionStatus', 'UPDATE')
     OR NOT has_column_privilege(runtime_oid, 'public."Evidence"'::regclass, 'extractedText', 'UPDATE')
  THEN
    RAISE EXCEPTION
      'proofpilot_runtime is missing a required application table or column privilege';
  END IF;

END $$;

-- Make policy/trigger recreation safe if an operator resumes a partially
-- completed migration. This drops policies only, never rows or tables.
DO $$
DECLARE p record;
BEGIN
  FOR p IN SELECT * FROM (VALUES
    ('proofpilot_runtime_user_select','User'), ('proofpilot_runtime_user_insert','User'), ('proofpilot_runtime_user_update','User'),
    ('proofpilot_runtime_workspace_select','Workspace'), ('proofpilot_runtime_workspace_insert','Workspace'),
    ('proofpilot_runtime_member_select','WorkspaceMember'), ('proofpilot_runtime_member_insert','WorkspaceMember'),
    ('proofpilot_runtime_task_select','Task'), ('proofpilot_runtime_task_insert','Task'), ('proofpilot_runtime_task_update','Task'),
    ('proofpilot_runtime_criterion_select','AcceptanceCriterion'), ('proofpilot_runtime_criterion_insert','AcceptanceCriterion'),
    ('proofpilot_runtime_submission_select','Submission'), ('proofpilot_runtime_submission_insert','Submission'),
    ('proofpilot_runtime_evidence_select','Evidence'), ('proofpilot_runtime_evidence_insert','Evidence'), ('proofpilot_runtime_evidence_update','Evidence'),
    ('proofpilot_runtime_criterion_evidence_select','CriterionEvidence'), ('proofpilot_runtime_criterion_evidence_insert','CriterionEvidence'),
    ('proofpilot_runtime_run_select','VerificationRun'), ('proofpilot_runtime_run_insert','VerificationRun'), ('proofpilot_runtime_run_update','VerificationRun'),
    ('proofpilot_runtime_result_select','CriterionResult'), ('proofpilot_runtime_result_insert','CriterionResult'),
    ('proofpilot_runtime_result_evidence_select','ResultEvidence'), ('proofpilot_runtime_result_evidence_insert','ResultEvidence'),
    ('proofpilot_runtime_review_select','Review'), ('proofpilot_runtime_review_insert','Review'),
    ('proofpilot_runtime_audit_select','AuditEvent'), ('proofpilot_runtime_audit_insert','AuditEvent')
  ) AS policies(policy_name, table_name)
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', p.policy_name, p.table_name);
  END LOOP;
END $$;

-- User rows are visible/mutable only for the verified user in app.user_id.
CREATE POLICY proofpilot_runtime_user_select ON public."User" FOR SELECT TO proofpilot_runtime
  USING ("id" = public.proofpilot_current_user_id());
CREATE POLICY proofpilot_runtime_user_insert ON public."User" FOR INSERT TO proofpilot_runtime
  WITH CHECK ("id" = public.proofpilot_current_user_id());
CREATE POLICY proofpilot_runtime_user_update ON public."User" FOR UPDATE TO proofpilot_runtime
  USING ("id" = public.proofpilot_current_user_id()) WITH CHECK ("id" = public.proofpilot_current_user_id());

CREATE POLICY proofpilot_runtime_workspace_select ON public."Workspace" FOR SELECT TO proofpilot_runtime
  USING ("createdByUserId" = public.proofpilot_current_user_id() OR public.proofpilot_is_workspace_member("id"));
CREATE POLICY proofpilot_runtime_workspace_insert ON public."Workspace" FOR INSERT TO proofpilot_runtime
  WITH CHECK ("createdByUserId" = public.proofpilot_current_user_id());

CREATE POLICY proofpilot_runtime_member_select ON public."WorkspaceMember" FOR SELECT TO proofpilot_runtime
  USING ("userId" = public.proofpilot_current_user_id() OR public.proofpilot_is_workspace_member("workspaceId"));
CREATE POLICY proofpilot_runtime_member_insert ON public."WorkspaceMember" FOR INSERT TO proofpilot_runtime
  WITH CHECK ("userId" = public.proofpilot_current_user_id() AND public.proofpilot_is_workspace_creator("workspaceId"));

CREATE POLICY proofpilot_runtime_task_select ON public."Task" FOR SELECT TO proofpilot_runtime
  USING (public.proofpilot_is_workspace_member("workspaceId"));
CREATE POLICY proofpilot_runtime_task_insert ON public."Task" FOR INSERT TO proofpilot_runtime
  WITH CHECK ("createdByUserId" = public.proofpilot_current_user_id() AND public.proofpilot_is_workspace_member("workspaceId"));
CREATE POLICY proofpilot_runtime_task_update ON public."Task" FOR UPDATE TO proofpilot_runtime
  USING (public.proofpilot_is_workspace_member("workspaceId")) WITH CHECK (public.proofpilot_is_workspace_member("workspaceId"));

CREATE POLICY proofpilot_runtime_criterion_select ON public."AcceptanceCriterion" FOR SELECT TO proofpilot_runtime
  USING (public.proofpilot_can_access_task("taskId"));
CREATE POLICY proofpilot_runtime_criterion_insert ON public."AcceptanceCriterion" FOR INSERT TO proofpilot_runtime
  WITH CHECK (public.proofpilot_can_access_task("taskId"));

CREATE POLICY proofpilot_runtime_submission_select ON public."Submission" FOR SELECT TO proofpilot_runtime
  USING (public.proofpilot_can_access_task("taskId"));
CREATE POLICY proofpilot_runtime_submission_insert ON public."Submission" FOR INSERT TO proofpilot_runtime
  WITH CHECK ("submittedByUserId" = public.proofpilot_current_user_id() AND public.proofpilot_can_access_task("taskId"));

CREATE POLICY proofpilot_runtime_evidence_select ON public."Evidence" FOR SELECT TO proofpilot_runtime
  USING (public.proofpilot_can_access_submission("submissionId"));
CREATE POLICY proofpilot_runtime_evidence_insert ON public."Evidence" FOR INSERT TO proofpilot_runtime
  WITH CHECK ("uploadedByUserId" = public.proofpilot_current_user_id() AND public.proofpilot_can_access_submission("submissionId"));
CREATE POLICY proofpilot_runtime_evidence_update
ON public."Evidence"
FOR UPDATE
TO proofpilot_runtime
USING (
  "uploadStatus" IN ('PENDING', 'STORED')
  AND "uploadedByUserId" = public.proofpilot_current_user_id()
  AND public.proofpilot_can_access_submission("submissionId")
)
WITH CHECK (
  "uploadStatus" IN ('STORED', 'FAILED')
  AND "uploadedByUserId" = public.proofpilot_current_user_id()
  AND public.proofpilot_can_access_submission("submissionId")
);

CREATE POLICY proofpilot_runtime_criterion_evidence_select ON public."CriterionEvidence" FOR SELECT TO proofpilot_runtime
  USING (public.proofpilot_can_access_criterion("criterionId") AND public.proofpilot_can_access_evidence("evidenceId"));
CREATE POLICY proofpilot_runtime_criterion_evidence_insert ON public."CriterionEvidence" FOR INSERT TO proofpilot_runtime
  WITH CHECK (public.proofpilot_can_access_criterion("criterionId") AND public.proofpilot_can_access_evidence("evidenceId"));

CREATE POLICY proofpilot_runtime_run_select ON public."VerificationRun" FOR SELECT TO proofpilot_runtime
  USING (public.proofpilot_can_access_submission("submissionId"));
CREATE POLICY proofpilot_runtime_run_insert ON public."VerificationRun" FOR INSERT TO proofpilot_runtime
  WITH CHECK (public.proofpilot_can_access_submission("submissionId"));
CREATE POLICY proofpilot_runtime_run_update ON public."VerificationRun" FOR UPDATE TO proofpilot_runtime
  USING (public.proofpilot_can_access_submission("submissionId")) WITH CHECK (public.proofpilot_can_access_submission("submissionId"));

CREATE POLICY proofpilot_runtime_result_select ON public."CriterionResult" FOR SELECT TO proofpilot_runtime
  USING (public.proofpilot_can_access_run("verificationRunId") AND public.proofpilot_can_access_criterion("criterionId"));
CREATE POLICY proofpilot_runtime_result_insert ON public."CriterionResult" FOR INSERT TO proofpilot_runtime
  WITH CHECK (public.proofpilot_can_access_run("verificationRunId") AND public.proofpilot_can_access_criterion("criterionId"));

CREATE POLICY proofpilot_runtime_result_evidence_select ON public."ResultEvidence" FOR SELECT TO proofpilot_runtime
  USING (public.proofpilot_can_access_result("resultId") AND public.proofpilot_can_access_evidence("evidenceId"));
CREATE POLICY proofpilot_runtime_result_evidence_insert ON public."ResultEvidence" FOR INSERT TO proofpilot_runtime
  WITH CHECK (public.proofpilot_can_access_result("resultId") AND public.proofpilot_can_access_evidence("evidenceId"));

CREATE POLICY proofpilot_runtime_review_select ON public."Review" FOR SELECT TO proofpilot_runtime
  USING (public.proofpilot_can_access_task("taskId"));
CREATE POLICY proofpilot_runtime_review_insert ON public."Review" FOR INSERT TO proofpilot_runtime
  WITH CHECK ("reviewerUserId" = public.proofpilot_current_user_id() AND public.proofpilot_can_access_task("taskId"));

CREATE POLICY proofpilot_runtime_audit_select ON public."AuditEvent" FOR SELECT TO proofpilot_runtime
  USING (public.proofpilot_is_workspace_member("workspaceId"));
CREATE POLICY proofpilot_runtime_audit_insert ON public."AuditEvent" FOR INSERT TO proofpilot_runtime
  WITH CHECK (
    "actorUserId" = public.proofpilot_current_user_id()
    AND public.proofpilot_is_workspace_member("workspaceId")
  );

DO $$
DECLARE
  runtime_oid oid := (SELECT oid FROM pg_roles WHERE rolname = 'proofpilot_runtime');
  expected_policies record;
  app_tables text[] := ARRAY[
    'User', 'Workspace', 'WorkspaceMember', 'Task', 'AcceptanceCriterion',
    'Submission', 'Evidence', 'CriterionEvidence', 'VerificationRun',
    'CriterionResult', 'ResultEvidence', 'Review', 'AuditEvent'
  ];
BEGIN
  FOR expected_policies IN SELECT * FROM (VALUES
    ('User','proofpilot_runtime_user_select','r'), ('User','proofpilot_runtime_user_insert','a'), ('User','proofpilot_runtime_user_update','w'),
    ('Workspace','proofpilot_runtime_workspace_select','r'), ('Workspace','proofpilot_runtime_workspace_insert','a'),
    ('WorkspaceMember','proofpilot_runtime_member_select','r'), ('WorkspaceMember','proofpilot_runtime_member_insert','a'),
    ('Task','proofpilot_runtime_task_select','r'), ('Task','proofpilot_runtime_task_insert','a'), ('Task','proofpilot_runtime_task_update','w'),
    ('AcceptanceCriterion','proofpilot_runtime_criterion_select','r'), ('AcceptanceCriterion','proofpilot_runtime_criterion_insert','a'),
    ('Submission','proofpilot_runtime_submission_select','r'), ('Submission','proofpilot_runtime_submission_insert','a'),
    ('Evidence','proofpilot_runtime_evidence_select','r'), ('Evidence','proofpilot_runtime_evidence_insert','a'), ('Evidence','proofpilot_runtime_evidence_update','w'),
    ('CriterionEvidence','proofpilot_runtime_criterion_evidence_select','r'), ('CriterionEvidence','proofpilot_runtime_criterion_evidence_insert','a'),
    ('VerificationRun','proofpilot_runtime_run_select','r'), ('VerificationRun','proofpilot_runtime_run_insert','a'), ('VerificationRun','proofpilot_runtime_run_update','w'),
    ('CriterionResult','proofpilot_runtime_result_select','r'), ('CriterionResult','proofpilot_runtime_result_insert','a'),
    ('ResultEvidence','proofpilot_runtime_result_evidence_select','r'), ('ResultEvidence','proofpilot_runtime_result_evidence_insert','a'),
    ('Review','proofpilot_runtime_review_select','r'), ('Review','proofpilot_runtime_review_insert','a'),
    ('AuditEvent','proofpilot_runtime_audit_select','r'), ('AuditEvent','proofpilot_runtime_audit_insert','a')
  ) AS required(table_name, policy_name, command)
  LOOP

    IF NOT EXISTS (
      SELECT 1
      FROM pg_policy p
      JOIN pg_class c ON c.oid = p.polrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public'
        AND c.relname = expected_policies.table_name
        AND p.polname = expected_policies.policy_name
        AND p.polcmd = expected_policies.command
        AND p.polpermissive IS TRUE
        AND p.polroles = ARRAY[runtime_oid]::oid[]
        AND (
          (expected_policies.command IN ('r', 'w') AND p.polqual IS NOT NULL)
          OR expected_policies.command NOT IN ('r', 'w')
        )
        AND (
          (expected_policies.command IN ('a', 'w') AND p.polwithcheck IS NOT NULL)
          OR expected_policies.command NOT IN ('a', 'w')
        )
    ) THEN
      RAISE EXCEPTION
        'Missing or incorrectly configured RLS policy % on %',
        expected_policies.policy_name,
        expected_policies.table_name;
    END IF;
  END LOOP;

  IF EXISTS (
    SELECT 1
    FROM pg_policy p
    JOIN pg_class c ON c.oid = p.polrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relname = ANY(app_tables)
      AND (
        0 = ANY(p.polroles)
        OR runtime_oid = ANY(p.polroles)
      )
      AND p.polname::text NOT IN (
        'proofpilot_runtime_user_select',
        'proofpilot_runtime_user_insert',
        'proofpilot_runtime_user_update',
        'proofpilot_runtime_workspace_select',
        'proofpilot_runtime_workspace_insert',
        'proofpilot_runtime_member_select',
        'proofpilot_runtime_member_insert',
        'proofpilot_runtime_task_select',
        'proofpilot_runtime_task_insert',
        'proofpilot_runtime_task_update',
        'proofpilot_runtime_criterion_select',
        'proofpilot_runtime_criterion_insert',
        'proofpilot_runtime_submission_select',
        'proofpilot_runtime_submission_insert',
        'proofpilot_runtime_evidence_select',
        'proofpilot_runtime_evidence_insert',
        'proofpilot_runtime_evidence_update',
        'proofpilot_runtime_criterion_evidence_select',
        'proofpilot_runtime_criterion_evidence_insert',
        'proofpilot_runtime_run_select',
        'proofpilot_runtime_run_insert',
        'proofpilot_runtime_run_update',
        'proofpilot_runtime_result_select',
        'proofpilot_runtime_result_insert',
        'proofpilot_runtime_result_evidence_select',
        'proofpilot_runtime_result_evidence_insert',
        'proofpilot_runtime_review_select',
        'proofpilot_runtime_review_insert',
        'proofpilot_runtime_audit_select',
        'proofpilot_runtime_audit_insert'
      )
  ) THEN
    RAISE EXCEPTION
      'Unexpected PUBLIC or proofpilot_runtime RLS policy remains on an application table; reconcile it before migration';
  END IF;
END $$;

-- Refuse pre-existing duplicate per-run reviews rather than removing history.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public."Review" GROUP BY "verificationRunId" HAVING count(*) > 1) THEN
    RAISE EXCEPTION 'Duplicate reviews per verification run exist; reconcile without deleting history before adding the uniqueness constraint';
  END IF;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS "Review_verificationRunId_key" ON public."Review"("verificationRunId");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_index i
    JOIN pg_class idx ON idx.oid = i.indexrelid
    JOIN pg_am am ON am.oid = idx.relam
    JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attname = 'verificationRunId'
    JOIN pg_type ty ON ty.oid = a.atttypid
    JOIN pg_opclass opc ON opc.oid = i.indclass[0]
    WHERE i.indrelid = 'public."Review"'::regclass
      AND idx.relname = 'Review_verificationRunId_key'
      AND am.amname = 'btree'
      AND i.indisunique AND i.indisvalid AND i.indisready AND i.indislive
      AND i.indpred IS NULL AND i.indexprs IS NULL
      AND i.indnkeyatts = 1 AND i.indnatts = 1
      AND i.indkey[0] = a.attnum AND i.indoption[0] = 0
      AND opc.opcdefault AND opc.opcintype = ty.oid
  ) THEN
    RAISE EXCEPTION 'Review_verificationRunId_key exists but is not the expected valid unique index';
  END IF;
END $$;

-- Triggers protect future writes; reject inconsistent historical links without
-- modifying them so operators can reconcile the exact rows before proceeding.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public."CriterionEvidence" ce
    JOIN public."AcceptanceCriterion" c ON c."id" = ce."criterionId"
    JOIN public."Evidence" e ON e."id" = ce."evidenceId"
    JOIN public."Submission" s ON s."id" = e."submissionId"
    WHERE c."taskId" <> s."taskId"
  ) THEN RAISE EXCEPTION 'Existing criterion/evidence links cross task boundaries'; END IF;
  IF EXISTS (
    SELECT 1 FROM public."CriterionResult" cr
    JOIN public."VerificationRun" r ON r."id" = cr."verificationRunId"
    JOIN public."Submission" s ON s."id" = r."submissionId"
    JOIN public."AcceptanceCriterion" c ON c."id" = cr."criterionId"
    WHERE c."taskId" <> s."taskId" OR c."revision" <> s."criteriaRevision"
  ) THEN RAISE EXCEPTION 'Existing criterion results do not match their submission task/revision'; END IF;
  IF EXISTS (
    SELECT 1 FROM public."ResultEvidence" re
    JOIN public."CriterionResult" cr ON cr."id" = re."resultId"
    JOIN public."VerificationRun" r ON r."id" = cr."verificationRunId"
    JOIN public."Evidence" e ON e."id" = re."evidenceId"
    WHERE e."submissionId" <> r."submissionId"
  ) THEN RAISE EXCEPTION 'Existing result evidence links cross submission boundaries'; END IF;
  IF EXISTS (
    SELECT 1 FROM public."Review" rv
    JOIN public."Submission" s ON s."id" = rv."submissionId"
    JOIN public."VerificationRun" r ON r."id" = rv."verificationRunId"
    WHERE s."taskId" <> rv."taskId" OR r."submissionId" <> rv."submissionId"
  ) THEN RAISE EXCEPTION 'Existing reviews do not match their task/submission/run'; END IF;
  IF EXISTS (
    SELECT 1 FROM public."AuditEvent" ae
    JOIN public."Task" t ON t."id" = ae."taskId"
    WHERE ae."taskId" IS NOT NULL AND t."workspaceId" <> ae."workspaceId"
  ) THEN RAISE EXCEPTION 'Existing audit tasks do not match their event workspace'; END IF;
END $$;

-- Database-level relationship checks supplement API validation and RLS.
CREATE FUNCTION public.proofpilot_validate_criterion_evidence()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public."AcceptanceCriterion" c
    JOIN public."Evidence" e ON e."id" = NEW."evidenceId"
    JOIN public."Submission" s ON s."id" = e."submissionId"
    WHERE c."id" = NEW."criterionId" AND c."taskId" = s."taskId"
  ) THEN RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'criterion evidence must belong to the criterion task'; END IF;
  RETURN NEW;
END $$;

CREATE FUNCTION public.proofpilot_validate_criterion_result()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public."VerificationRun" r
    JOIN public."Submission" s ON s."id" = r."submissionId"
    JOIN public."AcceptanceCriterion" c ON c."taskId" = s."taskId" AND c."revision" = s."criteriaRevision"
    WHERE r."id" = NEW."verificationRunId" AND c."id" = NEW."criterionId"
  ) THEN RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'criterion result must match the run submission revision'; END IF;
  RETURN NEW;
END $$;

CREATE FUNCTION public.proofpilot_validate_result_evidence()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public."CriterionResult" cr
    JOIN public."VerificationRun" r ON r."id" = cr."verificationRunId"
    JOIN public."Evidence" e ON e."id" = NEW."evidenceId" AND e."submissionId" = r."submissionId"
    WHERE cr."id" = NEW."resultId"
  ) THEN RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'result evidence must belong to the run submission'; END IF;
  RETURN NEW;
END $$;

CREATE FUNCTION public.proofpilot_validate_review_links()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public."Task" t
    JOIN public."Submission" s ON s."taskId" = t."id"
    JOIN public."VerificationRun" r ON r."id" = NEW."verificationRunId" AND r."submissionId" = s."id"
    WHERE s."id" = NEW."submissionId" AND s."taskId" = NEW."taskId"
      AND t."status" = 'UNDER_VERIFICATION' AND t."archivedAt" IS NULL
      AND r."status" IN ('COMPLETED', 'FAILED')
  ) THEN RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'review links must match an active task and a terminal verification run'; END IF;
  RETURN NEW;
END $$;

CREATE FUNCTION public.proofpilot_validate_audit_task()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NEW."taskId" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public."Task" t WHERE t."id" = NEW."taskId" AND t."workspaceId" = NEW."workspaceId"
  ) THEN RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'audit task must belong to the event workspace'; END IF;
  RETURN NEW;
END $$;


CREATE FUNCTION public.proofpilot_validate_evidence_transition()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  -- Allow only the initial PENDING -> STORED or PENDING -> FAILED transition.
  -- Do not block subsequent extraction updates when uploadStatus is unchanged.
  IF NEW."uploadStatus" IS DISTINCT FROM OLD."uploadStatus" THEN
    IF OLD."uploadStatus" <> 'PENDING'
       OR NEW."uploadStatus" NOT IN ('STORED', 'FAILED') THEN
      RAISE EXCEPTION USING
        ERRCODE = '23514',
        MESSAGE = 'evidence may only transition once from PENDING to STORED or FAILED';
    END IF;
  END IF;

  -- Evidence identity and original file metadata are always immutable,
  -- regardless of whether uploadStatus changes.
  IF ROW(
    NEW."id",
    NEW."submissionId",
    NEW."uploadedByUserId",
    NEW."storagePath",
    NEW."fileName",
    NEW."mimeType",
    NEW."fileSize",
    NEW."sha256",
    NEW."uploadedAt"
  ) IS DISTINCT FROM ROW(
    OLD."id",
    OLD."submissionId",
    OLD."uploadedByUserId",
    OLD."storagePath",
    OLD."fileName",
    OLD."mimeType",
    OLD."fileSize",
    OLD."sha256",
    OLD."uploadedAt"
  ) THEN
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      MESSAGE = 'evidence identity and file metadata are immutable';
  END IF;

  RETURN NEW;
END
$$;


DROP TRIGGER IF EXISTS proofpilot_validate_criterion_evidence_trigger ON public."CriterionEvidence";
CREATE TRIGGER proofpilot_validate_criterion_evidence_trigger
  BEFORE INSERT OR UPDATE ON public."CriterionEvidence" FOR EACH ROW EXECUTE FUNCTION public.proofpilot_validate_criterion_evidence();
DROP TRIGGER IF EXISTS proofpilot_validate_criterion_result_trigger ON public."CriterionResult";
CREATE TRIGGER proofpilot_validate_criterion_result_trigger
  BEFORE INSERT OR UPDATE ON public."CriterionResult" FOR EACH ROW EXECUTE FUNCTION public.proofpilot_validate_criterion_result();
DROP TRIGGER IF EXISTS proofpilot_validate_result_evidence_trigger ON public."ResultEvidence";
CREATE TRIGGER proofpilot_validate_result_evidence_trigger
  BEFORE INSERT OR UPDATE ON public."ResultEvidence" FOR EACH ROW EXECUTE FUNCTION public.proofpilot_validate_result_evidence();
DROP TRIGGER IF EXISTS proofpilot_validate_review_links_trigger ON public."Review";
CREATE TRIGGER proofpilot_validate_review_links_trigger
  BEFORE INSERT OR UPDATE ON public."Review" FOR EACH ROW EXECUTE FUNCTION public.proofpilot_validate_review_links();
DROP TRIGGER IF EXISTS proofpilot_validate_audit_task_trigger ON public."AuditEvent";
CREATE TRIGGER proofpilot_validate_audit_task_trigger
  BEFORE INSERT OR UPDATE ON public."AuditEvent" FOR EACH ROW EXECUTE FUNCTION public.proofpilot_validate_audit_task();
DROP TRIGGER IF EXISTS proofpilot_validate_evidence_transition_trigger ON public."Evidence";
CREATE TRIGGER proofpilot_validate_evidence_transition_trigger
  BEFORE UPDATE ON public."Evidence" FOR EACH ROW EXECUTE FUNCTION public.proofpilot_validate_evidence_transition();

-- Functions are not callable as a public API; triggers execute as invoker and
-- still apply the caller's table privileges and RLS policies.
REVOKE ALL ON FUNCTION public.proofpilot_validate_criterion_evidence() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.proofpilot_validate_criterion_result() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.proofpilot_validate_result_evidence() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.proofpilot_validate_review_links() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.proofpilot_validate_audit_task() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.proofpilot_validate_evidence_transition() FROM PUBLIC;


-- Verify all six integrity triggers have their exact expected definitions.
DO $$
DECLARE
  expected record;
  actual_count integer;
BEGIN
  FOR expected IN
    SELECT *
    FROM (VALUES
      ('CriterionEvidence', 'proofpilot_validate_criterion_evidence_trigger',
       'proofpilot_validate_criterion_evidence', 23),
      ('CriterionResult', 'proofpilot_validate_criterion_result_trigger',
       'proofpilot_validate_criterion_result', 23),
      ('ResultEvidence', 'proofpilot_validate_result_evidence_trigger',
       'proofpilot_validate_result_evidence', 23),
      ('Review', 'proofpilot_validate_review_links_trigger',
       'proofpilot_validate_review_links', 23),
      ('AuditEvent', 'proofpilot_validate_audit_task_trigger',
       'proofpilot_validate_audit_task', 23),
      ('Evidence', 'proofpilot_validate_evidence_transition_trigger',
       'proofpilot_validate_evidence_transition', 19)
    ) AS expected_triggers(
      table_name,
      trigger_name,
      function_name,
      trigger_type
    )
  LOOP
    SELECT count(*)
    INTO actual_count
    FROM pg_trigger t
    JOIN pg_class c ON c.oid = t.tgrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND t.tgname = expected.trigger_name;

    IF actual_count <> 1 OR NOT EXISTS (
      SELECT 1
      FROM pg_trigger t
      JOIN pg_class c ON c.oid = t.tgrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public'
        AND c.relname = expected.table_name
        AND t.tgname = expected.trigger_name
        AND t.tgfoid = to_regprocedure(
          'public.' || expected.function_name || '()'
        )
        AND t.tgtype = expected.trigger_type
        AND NOT t.tgisinternal
        AND t.tgenabled = 'O'
    ) THEN
      RAISE EXCEPTION
        'ProofPilot trigger % is missing, duplicated, disabled, or has an incorrect definition',
        expected.trigger_name;
    END IF;
  END LOOP;
END $$;


-- Validate every exact helper signature and ACL after creation.
DO $$
DECLARE
  executor_oid oid := (SELECT oid FROM pg_roles WHERE rolname = current_user);
  runtime_oid oid := (SELECT oid FROM pg_roles WHERE rolname = 'proofpilot_runtime');
  expected record;
  function_oid oid;
  function_owner oid;
  function_is_definer boolean;
  function_settings text[];
  runtime_execute boolean;
BEGIN
  FOR expected IN SELECT * FROM (VALUES
    ('public.proofpilot_current_user_id()', false, true, ARRAY['search_path=pg_catalog']::text[]),
    ('public.proofpilot_is_workspace_member(uuid)', true, true, ARRAY['search_path=pg_catalog, pg_temp','row_security=off']::text[]),
    ('public.proofpilot_is_workspace_creator(uuid)', true, true, ARRAY['search_path=pg_catalog, pg_temp','row_security=off']::text[]),
    ('public.proofpilot_can_access_task(uuid)', true, true, ARRAY['search_path=pg_catalog, pg_temp','row_security=off']::text[]),
    ('public.proofpilot_can_access_submission(uuid)', true, true, ARRAY['search_path=pg_catalog, pg_temp','row_security=off']::text[]),
    ('public.proofpilot_can_access_criterion(uuid)', true, true, ARRAY['search_path=pg_catalog, pg_temp','row_security=off']::text[]),
    ('public.proofpilot_can_access_evidence(uuid)', true, true, ARRAY['search_path=pg_catalog, pg_temp','row_security=off']::text[]),
    ('public.proofpilot_can_access_run(uuid)', true, true, ARRAY['search_path=pg_catalog, pg_temp','row_security=off']::text[]),
    ('public.proofpilot_can_access_result(uuid)', true, true, ARRAY['search_path=pg_catalog, pg_temp','row_security=off']::text[]),
    ('public.proofpilot_validate_criterion_evidence()', false, false, ARRAY['search_path=pg_catalog, pg_temp']::text[]),
    ('public.proofpilot_validate_criterion_result()', false, false, ARRAY['search_path=pg_catalog, pg_temp']::text[]),
    ('public.proofpilot_validate_result_evidence()', false, false, ARRAY['search_path=pg_catalog, pg_temp']::text[]),
    ('public.proofpilot_validate_review_links()', false, false, ARRAY['search_path=pg_catalog, pg_temp']::text[]),
    ('public.proofpilot_validate_audit_task()', false, false, ARRAY['search_path=pg_catalog, pg_temp']::text[]),
    ('public.proofpilot_validate_evidence_transition()', false, false, ARRAY['search_path=pg_catalog, pg_temp']::text[])
  ) AS f(signature, security_definer, runtime_can_execute, settings)
  LOOP
    function_oid := to_regprocedure(expected.signature)::oid;
    SELECT p.proowner, p.prosecdef, p.proconfig
      INTO function_owner, function_is_definer, function_settings
      FROM pg_proc p WHERE p.oid = function_oid;
    IF function_oid IS NULL OR function_owner <> executor_oid
       OR function_is_definer IS DISTINCT FROM expected.security_definer
       OR function_settings IS NULL
       OR NOT (function_settings @> expected.settings)
       OR cardinality(function_settings) <> cardinality(expected.settings) THEN
      RAISE EXCEPTION 'ProofPilot helper signature %, owner, SECURITY DEFINER mode, or function settings are unsafe', expected.signature;
    END IF;
    runtime_execute := has_function_privilege(runtime_oid, function_oid, 'EXECUTE');
    IF runtime_execute IS DISTINCT FROM expected.runtime_can_execute THEN
      RAISE EXCEPTION 'Unexpected proofpilot_runtime EXECUTE privilege for %', expected.signature;
    END IF;
    IF EXISTS (
      SELECT 1 FROM aclexplode(COALESCE(
        (SELECT p.proacl FROM pg_proc p WHERE p.oid = function_oid),
        acldefault('f', function_owner)
      )) a
      WHERE a.grantee = 0
         OR (a.grantee <> executor_oid AND NOT (expected.runtime_can_execute AND a.grantee = runtime_oid))
    ) THEN
      RAISE EXCEPTION 'Unexpected PUBLIC or role-specific EXECUTE grant on %', expected.signature;
    END IF;
  END LOOP;
END $$;

COMMIT;
