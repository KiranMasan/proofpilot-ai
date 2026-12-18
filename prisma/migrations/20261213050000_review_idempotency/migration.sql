
BEGIN;

ALTER TABLE public."Review"
  ADD COLUMN "idempotencyKey" UUID,
  ADD COLUMN "requestHash" VARCHAR(64);

-- A key and its request fingerprint must always be stored together.
ALTER TABLE public."Review"
  ADD CONSTRAINT "Review_idempotency_fields_check"
  CHECK (
    ("idempotencyKey" IS NULL AND "requestHash" IS NULL)
    OR
    ("idempotencyKey" IS NOT NULL AND "requestHash" IS NOT NULL)
  );

-- Prevent a reviewer from reusing the same key for another review.
CREATE UNIQUE INDEX "Review_reviewerUserId_idempotencyKey_key"
  ON public."Review" ("reviewerUserId", "idempotencyKey");

COMMIT;
