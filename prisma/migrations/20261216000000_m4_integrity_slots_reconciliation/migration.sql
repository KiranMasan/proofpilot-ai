BEGIN;

ALTER TABLE public."Evidence"
  ADD COLUMN "reconciliationLeaseToken" UUID,
  ADD COLUMN "reconciliationLeaseExpiresAt" TIMESTAMP(3),
  ADD COLUMN "reconciliationAttempts" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "nextReconciliationAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ADD COLUMN "lastReconciliationError" TEXT;

ALTER TABLE public."Evidence"
  ADD CONSTRAINT "Evidence_sha256_format_check"
  CHECK ("sha256" IS NULL OR "sha256" ~ '^[0-9a-f]{64}$');

ALTER TABLE public."Evidence"
  ADD CONSTRAINT "Evidence_fileSize_positive_check"
  CHECK ("fileSize" > 0);

ALTER TABLE public."Evidence"
  ADD CONSTRAINT "Evidence_reconciliation_attempts_check"
  CHECK ("reconciliationAttempts" >= 0);

CREATE INDEX "Evidence_uploadStatus_nextReconciliationAt_idx"
  ON public."Evidence" ("uploadStatus", "nextReconciliationAt");

CREATE TABLE public."UploadSlot" (
  "id" INTEGER NOT NULL,
  "leaseToken" UUID,
  "leaseOwnerUserId" UUID,
  "leaseExpiresAt" TIMESTAMP(3),
  "leaseAcquiredAt" TIMESTAMP(3),
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "UploadSlot_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "UploadSlot_id_check" CHECK ("id" BETWEEN 1 AND 3)
);

INSERT INTO public."UploadSlot"
  ("id", "leaseToken", "leaseOwnerUserId", "leaseExpiresAt", "leaseAcquiredAt", "updatedAt")
VALUES
  (1, NULL, NULL, NULL, NULL, CURRENT_TIMESTAMP),
  (2, NULL, NULL, NULL, NULL, CURRENT_TIMESTAMP),
  (3, NULL, NULL, NULL, NULL, CURRENT_TIMESTAMP);

REVOKE ALL ON TABLE public."Evidence" FROM PUBLIC;
REVOKE ALL ON TABLE public."UploadSlot" FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.proofpilot_acquire_upload_slot(
  p_owner_user_id UUID,
  p_lease_token UUID,
  p_lease_seconds INTEGER
)
RETURNS TABLE (
  slot_id INTEGER,
  lease_token UUID,
  lease_expires_at TIMESTAMP(3)
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  claimed public."UploadSlot";
BEGIN
  IF p_owner_user_id IS NULL OR p_lease_token IS NULL
     OR p_lease_seconds < 30 OR p_lease_seconds > 240 THEN
    RAISE EXCEPTION 'invalid upload slot lease parameters';
  END IF;

  SELECT s.*
  INTO claimed
  FROM public."UploadSlot" s
  WHERE s."leaseToken" IS NULL
     OR s."leaseExpiresAt" IS NULL
     OR s."leaseExpiresAt" <= CLOCK_TIMESTAMP()
  ORDER BY s."id"
  FOR UPDATE SKIP LOCKED
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  UPDATE public."UploadSlot" s
  SET "leaseToken" = p_lease_token,
      "leaseOwnerUserId" = p_owner_user_id,
      "leaseExpiresAt" = CLOCK_TIMESTAMP() + make_interval(secs => p_lease_seconds),
      "leaseAcquiredAt" = CLOCK_TIMESTAMP(),
      "updatedAt" = CLOCK_TIMESTAMP()
  WHERE s."id" = claimed."id";

  RETURN QUERY
  SELECT s."id", s."leaseToken", s."leaseExpiresAt"
  FROM public."UploadSlot" s
  WHERE s."id" = claimed."id";
END;
$$;

CREATE OR REPLACE FUNCTION public.proofpilot_release_upload_slot(
  p_slot_id INTEGER,
  p_owner_user_id UUID,
  p_lease_token UUID
)
RETURNS BOOLEAN
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  UPDATE public."UploadSlot" s
  SET "leaseToken" = NULL,
      "leaseOwnerUserId" = NULL,
      "leaseExpiresAt" = NULL,
      "leaseAcquiredAt" = NULL,
      "updatedAt" = CLOCK_TIMESTAMP()
  WHERE s."id" = p_slot_id
    AND s."leaseOwnerUserId" = p_owner_user_id
    AND s."leaseToken" = p_lease_token
  RETURNING TRUE;
$$;

REVOKE ALL ON FUNCTION public.proofpilot_acquire_upload_slot(UUID, UUID, INTEGER) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.proofpilot_release_upload_slot(INTEGER, UUID, UUID) FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'proofpilot_runtime') THEN
    GRANT UPDATE (
      "reconciliationLeaseToken",
      "reconciliationLeaseExpiresAt",
      "reconciliationAttempts",
      "nextReconciliationAt",
      "lastReconciliationError"
    ) ON TABLE public."Evidence" TO proofpilot_runtime;

    DROP POLICY IF EXISTS proofpilot_runtime_evidence_update ON public."Evidence";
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

    REVOKE ALL ON TABLE public."UploadSlot" FROM proofpilot_runtime;
    GRANT EXECUTE ON FUNCTION public.proofpilot_acquire_upload_slot(UUID, UUID, INTEGER) TO proofpilot_runtime;
    GRANT EXECUTE ON FUNCTION public.proofpilot_release_upload_slot(INTEGER, UUID, UUID) TO proofpilot_runtime;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON TABLE public."UploadSlot" FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON TABLE public."UploadSlot" FROM authenticated;
  END IF;
END $$;

COMMIT;
