BEGIN;

ALTER TABLE public."VerificationRun"
  ADD COLUMN "requestedByUserId" UUID,
  ADD COLUMN "idempotencyKey" UUID,
  ADD COLUMN "requestHash" TEXT;

ALTER TABLE public."VerificationRun"
  ADD CONSTRAINT "VerificationRun_request_identity_check"
  CHECK (
    (
      "requestedByUserId" IS NULL
      AND "idempotencyKey" IS NULL
      AND "requestHash" IS NULL
    )
    OR
    (
      "requestedByUserId" IS NOT NULL
      AND "idempotencyKey" IS NOT NULL
      AND "requestHash" IS NOT NULL
      AND "requestHash" ~ '^[0-9a-f]{64}$'
    )
  );

ALTER TABLE public."VerificationRun"
  ADD CONSTRAINT "VerificationRun_requestedByUserId_fkey"
  FOREIGN KEY ("requestedByUserId")
  REFERENCES public."User"("id")
  ON DELETE RESTRICT
  ON UPDATE CASCADE;

CREATE UNIQUE INDEX "VerificationRun_requestedByUserId_submissionId_idempotencyKey_key"
  ON public."VerificationRun"("requestedByUserId", "submissionId", "idempotencyKey");

COMMIT;
