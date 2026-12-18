BEGIN;

ALTER TABLE public."Evidence"
  ADD COLUMN "uploadLeaseToken" UUID,
  ADD COLUMN "uploadLeaseExpiresAt" TIMESTAMP(3);

ALTER TABLE public."Evidence"
  ADD CONSTRAINT "Evidence_upload_lease_state_check"
  CHECK (
    (
      "uploadLeaseToken" IS NULL
      AND "uploadLeaseExpiresAt" IS NULL
    )
    OR
    (
      "uploadLeaseToken" IS NOT NULL
      AND "uploadLeaseExpiresAt" IS NOT NULL
      AND "uploadStatus" = 'PENDING'
    )
  );

CREATE INDEX "Evidence_upload_recovery_idx"
  ON public."Evidence" (
    "uploadStatus",
    "uploadLeaseExpiresAt",
    "nextReconciliationAt"
  );

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_roles
    WHERE rolname = 'proofpilot_runtime'
  ) THEN
    RAISE EXCEPTION 'proofpilot_runtime must exist before upload lease grants are applied';
  END IF;

  GRANT UPDATE (
    "uploadLeaseToken",
    "uploadLeaseExpiresAt"
  ) ON TABLE public."Evidence" TO proofpilot_runtime;

  DROP POLICY IF EXISTS proofpilot_runtime_evidence_update
    ON public."Evidence";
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
      "uploadStatus" IN ('PENDING', 'STORED', 'FAILED')
      AND "uploadedByUserId" = public.proofpilot_current_user_id()
      AND public.proofpilot_can_access_submission("submissionId")
    );
END
$$;

COMMIT;
