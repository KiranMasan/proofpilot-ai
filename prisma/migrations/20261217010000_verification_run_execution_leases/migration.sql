BEGIN;

ALTER TABLE public."VerificationRun"
  ADD COLUMN "executionLeaseToken" UUID,
  ADD COLUMN "executionLeaseExpiresAt" TIMESTAMP(3);

ALTER TABLE public."VerificationRun"
  ADD CONSTRAINT "VerificationRun_execution_lease_state_check"
  CHECK (
    (
      "executionLeaseToken" IS NULL
      AND "executionLeaseExpiresAt" IS NULL
    )
    OR
    (
      "executionLeaseToken" IS NOT NULL
      AND "executionLeaseExpiresAt" IS NOT NULL
      AND "status" = 'RUNNING'
    )
  );

CREATE INDEX "VerificationRun_execution_lease_recovery_idx"
  ON public."VerificationRun"("status", "executionLeaseExpiresAt");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_roles
    WHERE rolname = 'proofpilot_runtime'
  ) THEN
    RAISE EXCEPTION 'proofpilot_runtime must exist before verification lease grants are applied';
  END IF;

  GRANT UPDATE (
    "executionLeaseToken",
    "executionLeaseExpiresAt"
  ) ON TABLE public."VerificationRun" TO proofpilot_runtime;

  DROP POLICY IF EXISTS proofpilot_runtime_run_insert
    ON public."VerificationRun";
  CREATE POLICY proofpilot_runtime_run_insert
    ON public."VerificationRun"
    FOR INSERT
    TO proofpilot_runtime
    WITH CHECK (
      "requestedByUserId" = public.proofpilot_current_user_id()
      AND public.proofpilot_can_access_submission("submissionId")
    );
END
$$;

COMMIT;
