BEGIN;

CREATE INDEX "VerificationRun_requester_startedAt_rate_limit_idx"
  ON public."VerificationRun"("requestedByUserId", "startedAt");

COMMIT;
