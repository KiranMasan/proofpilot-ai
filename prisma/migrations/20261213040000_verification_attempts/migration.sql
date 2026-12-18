
BEGIN;

-- Add an attempt number to every verification run.
-- Keep the column nullable temporarily so existing rows can be backfilled.
ALTER TABLE "VerificationRun"
ADD COLUMN "attempt" INTEGER;

-- Backfill existing runs in chronological order.
-- Use the ID as a deterministic tie-breaker when timestamps are identical.
WITH numbered_runs AS (
    SELECT
        "id",
        ROW_NUMBER() OVER (
            PARTITION BY "submissionId"
            ORDER BY "startedAt" ASC, "id" ASC
        ) AS attempt_number
    FROM "VerificationRun"
)
UPDATE "VerificationRun" AS runs
SET "attempt" = numbered_runs.attempt_number
FROM numbered_runs
WHERE runs."id" = numbered_runs."id";

-- Every existing and future verification run must have an attempt number.
ALTER TABLE "VerificationRun"
ALTER COLUMN "attempt" SET NOT NULL;

-- Enforce unique attempt numbers within each submission.
CREATE UNIQUE INDEX "VerificationRun_submissionId_attempt_key"
ON "VerificationRun"("submissionId", "attempt");

-- Every attempt number must be a positive integer.
ALTER TABLE "VerificationRun"
ADD CONSTRAINT "VerificationRun_attempt_positive_check"
CHECK ("attempt" >= 1);

COMMIT;
