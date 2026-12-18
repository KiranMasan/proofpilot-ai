BEGIN;

CREATE OR REPLACE FUNCTION public.proofpilot_validate_evidence_transition()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW."uploadStatus" <> 'PENDING'
       OR NOT EXISTS (
         SELECT 1
         FROM public."Submission" AS s
         JOIN public."Task" AS t ON t."id" = s."taskId"
         WHERE s."id" = NEW."submissionId"
           AND s."criteriaRevision" = t."currentRevision"
           AND t."archivedAt" IS NULL
           AND t."status" IN ('DRAFT', 'IN_PROGRESS', 'NEEDS_CHANGES')
       ) THEN
      RAISE EXCEPTION USING
        ERRCODE = '23514',
        MESSAGE = 'evidence may only be reserved as PENDING for a current eligible task submission';
    END IF;

    RETURN NEW;
  END IF;

  IF NEW."uploadStatus" IS DISTINCT FROM OLD."uploadStatus" THEN
    IF OLD."uploadStatus" <> 'PENDING'
       OR NEW."uploadStatus" NOT IN ('STORED', 'FAILED') THEN
      RAISE EXCEPTION USING
        ERRCODE = '23514',
        MESSAGE = 'evidence may only transition once from PENDING to STORED or FAILED';
    END IF;
  END IF;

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

DROP TRIGGER IF EXISTS proofpilot_validate_evidence_transition_trigger
  ON public."Evidence";
CREATE TRIGGER proofpilot_validate_evidence_transition_trigger
  BEFORE INSERT OR UPDATE ON public."Evidence"
  FOR EACH ROW
  EXECUTE FUNCTION public.proofpilot_validate_evidence_transition();

DROP POLICY IF EXISTS proofpilot_runtime_evidence_insert
  ON public."Evidence";
CREATE POLICY proofpilot_runtime_evidence_insert
  ON public."Evidence"
  FOR INSERT
  TO proofpilot_runtime
  WITH CHECK (
    "uploadStatus" = 'PENDING'
    AND "uploadedByUserId" = public.proofpilot_current_user_id()
    AND public.proofpilot_can_access_submission("submissionId")
    AND EXISTS (
      SELECT 1
      FROM public."Submission" AS s
      JOIN public."Task" AS t ON t."id" = s."taskId"
      WHERE s."id" = "submissionId"
        AND s."criteriaRevision" = t."currentRevision"
        AND t."archivedAt" IS NULL
        AND t."status" IN ('DRAFT', 'IN_PROGRESS', 'NEEDS_CHANGES')
    )
  );

COMMIT;
