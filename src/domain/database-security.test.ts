
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) =>
  readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

const migration = () =>
  read("prisma/migrations/20261213030000_workspace_scoped_runtime/migration.sql");

const verificationAttemptsMigration = () =>
  read("prisma/migrations/20261213040000_verification_attempts/migration.sql");

const verificationRoute = () =>
  read("app/api/submissions/[submissionId]/verify/route.ts");

const uploadRoute = () =>
  read("app/api/tasks/[taskId]/evidence/route.ts");

const uploadSlotHardeningMigration = () =>
  read("prisma/migrations/20261216010000_m4_slot_and_reconciliation_hardening/migration.sql");

const evidenceInsertGuardMigration = () =>
  read("prisma/migrations/20261216020000_evidence_insert_guard/migration.sql");

const verificationIdempotencyMigration = () =>
  read("prisma/migrations/20261216030000_verification_idempotency/migration.sql");

const evidenceUploadLeasesMigration = () =>
  read("prisma/migrations/20261217000000_evidence_upload_leases/migration.sql");

const normalizeSql = (sql: string) =>
  sql.replace(/\s+/g, " ").trim();

const storagePolicies = () =>
  read("docs/plan/supabase-storage-policies.sql");

describe("database and storage security contracts (static source checks)", () => {
  it("validates the user UUID and sets transaction-local identity before database operations", () => {
    const wrapper = read("lib/db/scoped.ts");

    expect(wrapper).toContain("z.string().uuid().parse(userId)");
    expect(wrapper).toContain("$transaction(async (transaction)");
    expect(wrapper).toContain(
      "set_config('app.user_id', ${verifiedUserId}, true)"
    );

    expect(wrapper.indexOf("set_config")).toBeLessThan(
      wrapper.indexOf("return operation(transaction)")
    );
  });

  it("checks role bypass, memberships, ownership, effective CREATE and destructive table privileges", () => {
    const sql = migration();

    for (const condition of [
      "rolsuper",
      "rolbypassrls",
      "pg_auth_members",
      "pg_shdepend",
      "datdba",
      "has_database_privilege",
      "has_schema_privilege",
      "has_table_privilege",
    ]) {
      expect(sql).toContain(condition);
    }

    expect(sql).toContain("NOBYPASSRLS");
    expect(sql).not.toMatch(/GRANT\s+[^;]*BYPASSRLS/i);
  });

  it("wraps the security migration in an explicit transaction for Prisma Migrate", () => {
    const sql = migration();

    expect(sql).toMatch(/^\s*(?:--[^\n]*\r?\n)*\s*BEGIN;/);
    expect(sql.trimEnd()).toMatch(/COMMIT;\s*$/);
  });

  it("binds every helper signature and owner to the trusted migration executor", () => {
    const sql = migration();

    expect(sql).toContain("expected_helper_signatures text[]");
    expect(sql).toContain(
      "n.nspname NOT IN ('pg_catalog', 'information_schema')"
    );
    expect(sql).toContain("function_owner <> executor_oid");
    expect(sql).toContain(
      "Unexpected PUBLIC or role-specific EXECUTE grant"
    );
    expect(sql).toContain("p.oid NOT IN (");

    expect(sql).toContain("to_regprocedure(expected.signature)");
    expect(sql).toContain(
      "FOR expected IN SELECT * FROM (VALUES"
    );

    expect(sql).not.toMatch(
      /CREATE\s+OR\s+REPLACE\s+FUNCTION\s+public\.proofpilot_/i
    );
  });

  it("limits runtime UPDATE to non-ownership columns and protects review prerequisites", () => {
    const sql = normalizeSql(migration());

    expect(sql).toContain(
      'GRANT UPDATE ( "title", "description", "objective", "status", "priority", "dueDate", "currentRevision", "archivedAt", "updatedAt" ) ON public."Task" TO proofpilot_runtime;'
    );

    expect(sql).toContain(
      'GRANT UPDATE ("status", "summary", "errorCode", "completedAt") ON public."VerificationRun" TO proofpilot_runtime;'
    );

    expect(sql).toContain("has_column_privilege(runtime_oid,");
    expect(sql).toContain("'workspaceId', 'UPDATE')");

    expect(sql).toContain(
      "review links must match an active task and a terminal verification run"
    );
  });

  it("fails closed when service_role has application-table access and checks sequence and PUBLIC privileges", () => {
    const sql = migration();

    expect(sql).toContain(
      "Verify service_role"
    );
    expect(sql).toContain(
      "Supabase service_role retains effective privileges on application table"
    );
    expect(sql).toContain("has_sequence_privilege");
    expect(sql).toContain(
      "PUBLIC still has application-table privileges"
    );
    expect(sql).toContain(
      "direct Data API access must remain denied"
    );
  });

  it("requires RLS on all application tables and verifies role-specific policy coverage", () => {
    const sql = migration();

    expect(sql).toContain(
      "RLS must already be enabled on every application table"
    );
    expect(sql).toContain(
      "Missing or incorrectly configured RLS policy"
    );
    expect(sql).toContain("reserved ProofPilot policy name");
    expect(sql).toContain(
      "Unexpected PUBLIC or proofpilot_runtime RLS policy remains"
    );
    expect(sql).toContain("0 = ANY(p.polroles)");
    expect(sql).toContain("runtime_oid = ANY(p.polroles)");
    expect(sql).toContain("p.polpermissive IS TRUE");
    expect(sql).toContain(
      "p.polroles = ARRAY[runtime_oid]::oid[]"
    );
    expect(sql).toContain("p.polqual IS NOT NULL");
    expect(sql).toContain("p.polwithcheck IS NOT NULL");
    expect(sql).toContain("proofpilot_runtime_task_select");
    expect(sql).toContain("proofpilot_runtime_evidence_update");
    expect(sql).toContain("proofpilot_is_workspace_member");

    expect(sql).not.toMatch(
      /DROP\s+TABLE|TRUNCATE\s+TABLE|DELETE\s+FROM/i
    );
  });

  it("keeps security-definer functions owned, non-public and on a fixed search path", () => {
    const sql = migration();

    expect(sql).toContain(
      "SET search_path = pg_catalog, pg_temp"
    );
    expect(sql).toContain("function_owner <> executor_oid");
    expect(sql).toContain("a.grantee = 0");
    expect(sql).toContain(
      "unreviewed SECURITY DEFINER function"
    );
    expect(sql).toContain(
      "function_is_definer IS DISTINCT FROM expected.security_definer"
    );
    expect(sql).toContain(
      "function_settings @> expected.settings"
    );
  });

  it("allows same-workspace members while binding Storage reads to stored evidence and task paths", () => {
    const sql = storagePolicies();

    expect(sql).toContain(
      'wm."userId" = (SELECT auth.uid())'
    );
    expect(sql).toContain(
      'wm."disabledAt" IS NULL'
    );
    expect(sql).toContain(
      't."workspaceId"::text = pg_catalog.split_part(_name, \'/\', 1)'
    );
    expect(sql).toContain(
      't."id"::text = pg_catalog.split_part(_name, \'/\', 2)'
    );
    expect(sql).toContain(
      'e."uploadStatus" = \'STORED\''
    );
    expect(sql).toContain(
      "CREATE POLICY proofpilot_evidence_member_read"
    );
  });

  it("gates Storage INSERT to a server-created pending row and eligible task", () => {
    const sql = storagePolicies();

    expect(sql).toContain(
      "CREATE POLICY proofpilot_evidence_pending_upload"
    );
    expect(sql).toContain(
      'e."uploadStatus" = \'PENDING\''
    );
    expect(sql).toContain(
      'e."uploadedByUserId" = (SELECT auth.uid())'
    );
    expect(sql).toContain(
      't."status" IN (\'DRAFT\', \'IN_PROGRESS\', \'NEEDS_CHANGES\')'
    );
    expect(sql).toContain(
      "file_size_limit IS DISTINCT FROM 4194304"
    );
    expect(sql).toContain(
      "'image/png', 'image/jpeg', 'image/webp', 'application/pdf', 'text/plain', 'text/csv'"
    );
  });

  it("allows reconciliation reads only for the authenticated uploader's PENDING object", () => {
    const sql = storagePolicies();

    expect(sql).toContain(
      "proofpilot_storage_path_authorized(name, 'RECONCILE')"
    );
    expect(sql).toContain(
      "CREATE POLICY proofpilot_evidence_pending_reconcile"
    );
    expect(sql).toContain(
      "(_operation = 'RECONCILE' AND e.\"uploadStatus\" = 'PENDING'"
    );
    expect(sql).toContain(
      'e."uploadedByUserId" = (SELECT auth.uid())'
    );
  });


  it("uses Supabase postgres policy-management privileges without requiring Storage table ownership", () => {
    const sql = storagePolicies();

    expect(sql).toContain(
      "IF current_user <> 'postgres'"
    );
    expect(sql).toContain(
      "Supabase postgres admin role"
    );
    expect(sql).not.toContain(
      "owner of Storage/app tables"
    );
    expect(sql).not.toContain(
      "'storage.objects'::regclass, 'public."
    );
    expect(sql).not.toMatch(
      /GRANT\b[^;]*\bproofpilot_runtime\b/i
    );
    expect(sql).not.toMatch(
      /ALTER\s+ROLE\s+proofpilot_runtime/i
    );
  });

  it("keeps Storage policy replacement transactional and refuses unknown policies before replacement", () => {
    const sql = storagePolicies();

    expect(
      sql.indexOf("Unexpected anon/authenticated Storage policy remains")
    ).toBeLessThan(
      sql.indexOf("DROP POLICY IF EXISTS")
    );

    expect(
      sql.indexOf("BEGIN;")
    ).toBeLessThan(
      sql.indexOf("CREATE POLICY proofpilot_evidence_member_read")
    );

    expect(
      sql.lastIndexOf("COMMIT;")
    ).toBeGreaterThan(
      sql.indexOf("CREATE POLICY proofpilot_evidence_pending_upload")
    );
  });

  it("limits the Storage SECURITY DEFINER helper to the JWT user and authenticated policy checks", () => {
    const sql = storagePolicies();

    expect(sql).toContain(
      "LANGUAGE sql VOLATILE SECURITY DEFINER"
    );
    expect(sql).toContain(
      'AND wm."userId" = (SELECT auth.uid())'
    );
    expect(sql).toContain(
      'AND e."uploadedByUserId" = (SELECT auth.uid())'
    );
    expect(sql).toContain(
      "function_owner <> (SELECT oid FROM pg_roles WHERE rolname = 'postgres')"
    );
    expect(sql).toContain(
      "SET search_path = pg_catalog, pg_temp"
    );
    expect(sql).toContain(
      "SET row_security = off"
    );
    expect(sql).toContain(
      "FROM PUBLIC, anon"
    );
    expect(sql).toContain(
      "TO authenticated"
    );
    expect(sql).not.toContain("_user_id");
  });

  it("denies direct Storage deletion and makes the application evidence row immutable after upload", () => {
    const storage = storagePolicies();
    const migrationSql = migration();

    expect(storage).not.toMatch(
      /CREATE\s+POLICY[^;]*FOR\s+DELETE/i
    );
    expect(storage).not.toMatch(
      /CREATE\s+POLICY[^;]*FOR\s+UPDATE/i
    );
    expect(storage).toContain(
      "Unexpected anon/authenticated Storage policy remains"
    );
    expect(migrationSql).toContain(
      "evidence may only transition once from PENDING to STORED or FAILED"
    );
    expect(migrationSql).toContain(
      "evidence identity and file metadata are immutable"
    );
  });

  it("persists pending metadata before Storage and preserves uncertain uploads", () => {
    const route = read(
      "app/api/tasks/[taskId]/evidence/route.ts"
    );

    expect(route.indexOf("tx.evidence.create")).toBeLessThan(
      route.indexOf(".upload(storagePath")
    );

    expect(route).toContain(
      'uploadStatus: "PENDING"'
    );

    expect(route).toContain(
      "STORAGE_UPLOAD_OUTCOME_UNKNOWN"
    );

    expect(route).not.toContain("markEvidenceFailed");

    expect(route).not.toContain(
      'uploadStatus: "FAILED"'
    );

    expect(route).not.toContain(".remove(");
  });

  it("uses a database-timed upload lease and fences upload finalization", () => {
    const schema = read("prisma/schema.prisma");
    const migrationSql = evidenceUploadLeasesMigration();
    const uploadRoute = read("app/api/tasks/[taskId]/evidence/route.ts");
    const reconciliation = read("lib/evidence/reconcile.ts");

    expect(schema).toContain('uploadLeaseToken            String?   @db.Uuid');
    expect(schema).toContain('uploadLeaseExpiresAt        DateTime?');
    expect(migrationSql).toContain('"Evidence_upload_lease_state_check"');
    expect(normalizeSql(migrationSql)).toContain(
      'GRANT UPDATE ( "uploadLeaseToken", "uploadLeaseExpiresAt" ) ON TABLE public."Evidence" TO proofpilot_runtime;',
    );
    expect(migrationSql).toContain('CREATE POLICY proofpilot_runtime_evidence_update');
    expect(uploadRoute).toContain('clock_timestamp() +');
    expect(uploadRoute).toContain('"uploadLeaseToken" = ${uploadLeaseToken}::uuid');
    expect(uploadRoute).toContain('"uploadLeaseExpiresAt" > timezone');
    expect(reconciliation).toContain('"uploadLeaseExpiresAt" <= timezone');
  });

  it("binds verification inserts to the authenticated requester and fences run execution", () => {
    const schema = read("prisma/schema.prisma");
    const migrationSql = read(
      "prisma/migrations/20261217010000_verification_run_execution_leases/migration.sql",
    );
    const route = verificationRoute();

    expect(schema).toContain("executionLeaseToken      String?            @db.Uuid");
    expect(schema).toContain("executionLeaseExpiresAt  DateTime?");
    expect(migrationSql).toContain('"VerificationRun_execution_lease_state_check"');
    expect(migrationSql).toContain(
      '"requestedByUserId" = public.proofpilot_current_user_id()',
    );
    expect(migrationSql).toContain("public.proofpilot_can_access_submission");
    expect(migrationSql).not.toMatch(
      /UPDATE\s+public\."VerificationRun"/i,
    );
    expect(migrationSql).not.toContain(
      'ALTER COLUMN "requestedByUserId" SET NOT NULL',
    );
    expect(route).toContain(
      '"executionLeaseExpiresAt" <= timezone(\'UTC\', clock_timestamp())',
    );
    expect(route).toContain(
      '"executionLeaseToken" = ${executionLeaseToken}::uuid',
    );
    expect(route).toContain(
      '"executionLeaseExpiresAt" > timezone(\'UTC\', clock_timestamp())',
    );
    expect(route).toContain(
      '"startedAt" <= timezone(',
    );
    expect(route).toContain('eventType: "VERIFICATION_RECOVERED"');
    expect(route).not.toContain("Date.now()");
    expect(route).toContain('status: "RUNNING"');
    expect(route).toContain('{ status: 202 }');
  });

  it("independently verifies Auth on every API route and workspace membership on data routes", () => {
    const routes = [
      "app/api/ai/provider/route.ts",
      "app/api/tasks/route.ts",
      "app/api/tasks/[taskId]/route.ts",
      "app/api/tasks/[taskId]/activity/route.ts",
      "app/api/tasks/[taskId]/submit/route.ts",
      "app/api/tasks/[taskId]/review/route.ts",
      "app/api/tasks/[taskId]/evidence/route.ts",
      "app/api/submissions/[submissionId]/verify/route.ts",
      "app/api/evidence/[evidenceId]/signed-url/route.ts",
    ];

    for (const route of routes) {
      expect(read(route), route).toContain(
        "getAuthenticatedUser()"
      );
    }

    for (const route of routes.slice(1)) {
      expect(read(route), route).toContain(
        "getWorkspaceForUser"
      );
    }
  });

  it("does not provision a replacement workspace for a known user without active membership", () => {
    const workspaceProvisioning = read("lib/db/workspace.ts");
    const accessHelper = read("lib/auth/workspace-access.ts");
    const existingUserLookup = workspaceProvisioning.indexOf(
      "const existingUser = await transaction.user.findUnique"
    );
    const inactiveMembershipLookup = workspaceProvisioning.indexOf(
      "const existingMembership = await transaction.workspaceMember.findFirst"
    );
    const denial = workspaceProvisioning.indexOf(
      'throw new Error("WORKSPACE_ACCESS_DISABLED")'
    );
    const creation = workspaceProvisioning.indexOf(
      "return transaction.workspace.create"
    );

    expect(existingUserLookup).toBeGreaterThanOrEqual(0);
    expect(inactiveMembershipLookup).toBeGreaterThan(existingUserLookup);
    expect(denial).toBeGreaterThan(inactiveMembershipLookup);
    expect(creation).toBeGreaterThan(denial);
    expect(accessHelper).toContain(
      'error.message === "WORKSPACE_ACCESS_DISABLED"'
    );
    expect(accessHelper).toContain("return null");
  });

  it("keeps demo localStorage isolated from authenticated workspace rendering", () => {
    const home = read("app/page.tsx");
    const demo = read("app/demo-workspace.tsx");
    const authenticated = read(
      "app/dashboard/workspace-dashboard.tsx"
    );

    expect(home).toContain(
      'process.env.DEMO_MODE === "true"'
    );
    expect(home).toContain(
      "return <DemoWorkspace />"
    );
    expect(home).toContain(
      "AuthenticatedHome"
    );
    expect(demo).toContain(
      "localStorage.getItem"
    );
    expect(authenticated).not.toContain(
      "localStorage"
    );
    expect(authenticated).toContain(
      'fetch("/api/tasks"'
    );
  });

  it("grants Evidence read/create access and only the required upload-state updates", () => {
    const sql = normalizeSql(migration());

    expect(sql).toContain(
      'GRANT SELECT, INSERT ON public."Evidence" TO proofpilot_runtime;'
    );

    expect(sql).toContain(
      'GRANT UPDATE ("uploadStatus", "extractionStatus", "extractedText") ON public."Evidence" TO proofpilot_runtime;'
    );

    expect(sql).not.toContain(
      'GRANT UPDATE ON public."Evidence" TO proofpilot_runtime'
    );

    expect(sql).toContain(
      'has_table_privilege(runtime_oid, \'public."Evidence"\'::regclass, \'UPDATE\')'
    );

    expect(sql).toContain(
      'has_column_privilege(runtime_oid, \'public."Evidence"\'::regclass, \'uploadStatus\', \'UPDATE\')'
    );
  });

  // Verification attempt security regression tests.

  it("allows VerificationRun inserts but prevents runtime changes to attempt", () => {
    const sql = normalizeSql(migration());

    expect(sql).toContain(
      'GRANT SELECT, INSERT ON public."User", public."Task", public."VerificationRun" TO proofpilot_runtime;'
    );

    expect(sql).toContain(
      'GRANT UPDATE ("status", "summary", "errorCode", "completedAt") ON public."VerificationRun" TO proofpilot_runtime;'
    );

    expect(sql).not.toMatch(
      /GRANT\s+UPDATE\s*\([^)]*\battempt\b[^)]*\)\s*ON\s+public\."VerificationRun"/i
    );
  });

  it("enforces positive, non-null, unique verification attempt numbers", () => {
    const sql = normalizeSql(
      verificationAttemptsMigration()
    );

    expect(sql).toContain(
      'ALTER TABLE "VerificationRun" ADD COLUMN "attempt" INTEGER;'
    );

    expect(sql).toContain(
      'ALTER TABLE "VerificationRun" ALTER COLUMN "attempt" SET NOT NULL;'
    );

    expect(sql).toContain(
      'CREATE UNIQUE INDEX "VerificationRun_submissionId_attempt_key" ON "VerificationRun"("submissionId", "attempt");'
    );

    expect(sql).toContain(
      'ADD CONSTRAINT "VerificationRun_attempt_positive_check" CHECK ("attempt" >= 1);'
    );

    expect(sql).toContain(
      'PARTITION BY "submissionId" ORDER BY "startedAt" ASC, "id" ASC'
    );
  });

  it("binds global upload slot acquisition and release to the transaction-local user", () => {
    const sql = uploadSlotHardeningMigration();

    expect(sql).toContain("ARRAY[1, 2, 3]::INTEGER[]");
    expect(sql).toContain("CREATE UNIQUE INDEX \"UploadSlot_leaseToken_key\"");
    expect(sql).toContain("FOR UPDATE SKIP LOCKED");
    expect(
      sql.match(
        /p_owner_user_id IS DISTINCT FROM public\.proofpilot_current_user_id\(\)/g
      ),
    ).toHaveLength(2);
    expect(sql).toContain("REVOKE ALL ON TABLE public.\"UploadSlot\"");
    expect(sql).toContain("search_path = pg_catalog, pg_temp");
    expect(sql).toMatch(/^\s*BEGIN;/);
    expect(sql.trimEnd()).toMatch(/COMMIT;\s*$/);
  });

  it("allows evidence inserts only as PENDING for a current eligible task submission", () => {
    const sql = evidenceInsertGuardMigration();

    expect(sql).toContain("IF TG_OP = 'INSERT'");
    expect(sql).toContain('NEW."uploadStatus" <> \'PENDING\'');
    expect(sql).toContain('s."criteriaRevision" = t."currentRevision"');
    expect(sql).toContain("t.\"status\" IN ('DRAFT', 'IN_PROGRESS', 'NEEDS_CHANGES')");
    expect(sql).toContain("BEFORE INSERT OR UPDATE ON public.\"Evidence\"");
    expect(sql).toContain('"uploadStatus" = \'PENDING\'');
    expect(sql).toContain(
      '"uploadedByUserId" = public.proofpilot_current_user_id()'
    );
    expect(sql).toContain("public.proofpilot_can_access_submission");
  });

  it("adds nullable legacy-compatible verification idempotency identity and uniqueness", () => {
    const sql = verificationIdempotencyMigration();
    const route = verificationRoute();

    expect(sql).toContain('ADD COLUMN "requestedByUserId" UUID');
    expect(sql).toContain('ADD COLUMN "idempotencyKey" UUID');
    expect(sql).toContain('ADD COLUMN "requestHash" TEXT');
    expect(sql).toContain("requestHash\" ~ '^[0-9a-f]{64}$'");
    expect(sql).toContain(
      'ON public."VerificationRun"("requestedByUserId", "submissionId", "idempotencyKey")'
    );
    expect(route).toContain('request.headers.get("Idempotency-Key")');
    expect(route).toContain("createVerificationRequestHash");
    expect(route).toContain("IDEMPOTENCY_KEY_REUSED");
  });

  it("binds Storage uploads to the active database upload lease", () => {
    const policy = storagePolicies();
    const route = uploadRoute();

    expect(policy).toContain("LANGUAGE sql VOLATILE SECURITY DEFINER");
    expect(policy).toContain(
      "pg_catalog.split_part(_name, '/', 4) = e.\"uploadLeaseToken\"::text"
    );
    expect(policy).toContain(
      'e."uploadLeaseExpiresAt" > timezone(\'UTC\', clock_timestamp())'
    );
    expect(route).toContain(
      "`${membership.workspaceId}/${task.id}/${user.id}/${uploadLeaseToken}`"
    );
  });

  it("displays failed verification replay before the generic successful-response message", () => {
    const dashboard = read("app/dashboard/workspace-dashboard.tsx");
    const failedResult = dashboard.indexOf('body.run?.status === "FAILED"');
    const successResult = dashboard.indexOf("else if (response.ok)");

    expect(failedResult).toBeGreaterThanOrEqual(0);
    expect(successResult).toBeGreaterThan(failedResult);
  });

  it("locks the task before allocating a verification attempt", () => {
    const route = verificationRoute();

    const lockPosition = route.indexOf(
      "FOR UPDATE OF t"
    );

    const latestRunPosition = route.indexOf(
      "const latest = await tx.verificationRun.findFirst"
    );

    const attemptPosition = route.indexOf(
      "const nextAttempt = (latest?.attempt ?? 0) + 1"
    );

    const createPosition = route.indexOf(
      "const created = await tx.verificationRun.create"
    );

    expect(lockPosition).toBeGreaterThanOrEqual(0);
    expect(latestRunPosition).toBeGreaterThan(
      lockPosition
    );
    expect(attemptPosition).toBeGreaterThan(
      latestRunPosition
    );
    expect(createPosition).toBeGreaterThan(
      attemptPosition
    );
  });
});
