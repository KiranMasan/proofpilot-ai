BEGIN;

ALTER TABLE public."UploadSlot"
  ADD CONSTRAINT "UploadSlot_lease_state_check"
  CHECK (
    (
      "leaseToken" IS NULL
      AND "leaseOwnerUserId" IS NULL
      AND "leaseExpiresAt" IS NULL
      AND "leaseAcquiredAt" IS NULL
    )
    OR
    (
      "leaseToken" IS NOT NULL
      AND "leaseOwnerUserId" IS NOT NULL
      AND "leaseExpiresAt" IS NOT NULL
      AND "leaseAcquiredAt" IS NOT NULL
    )
  );

CREATE UNIQUE INDEX "UploadSlot_leaseToken_key"
  ON public."UploadSlot" ("leaseToken")
  WHERE "leaseToken" IS NOT NULL;

DO $$
BEGIN
  IF (
    SELECT array_agg("id" ORDER BY "id")
    FROM public."UploadSlot"
  ) IS DISTINCT FROM ARRAY[1, 2, 3]::INTEGER[] THEN
    RAISE EXCEPTION 'UploadSlot must contain exactly the permanent IDs 1, 2 and 3';
  END IF;
END
$$;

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
  IF p_owner_user_id IS NULL
     OR p_owner_user_id IS DISTINCT FROM public.proofpilot_current_user_id()
     OR p_lease_token IS NULL
     OR p_lease_seconds IS NULL
     OR p_lease_seconds < 30
     OR p_lease_seconds > 240 THEN
    RAISE EXCEPTION 'invalid upload slot acquisition';
  END IF;

  SELECT s.*
  INTO claimed
  FROM public."UploadSlot" AS s
  WHERE s."leaseToken" IS NULL
     OR s."leaseExpiresAt" <= timezone('UTC', clock_timestamp())
  ORDER BY s."id"
  FOR UPDATE SKIP LOCKED
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  UPDATE public."UploadSlot" AS s
  SET "leaseToken" = p_lease_token,
      "leaseOwnerUserId" = p_owner_user_id,
      "leaseExpiresAt" = timezone(
        'UTC',
        clock_timestamp() + (p_lease_seconds * INTERVAL '1 second')
      ),
      "leaseAcquiredAt" = timezone('UTC', clock_timestamp()),
      "updatedAt" = timezone('UTC', clock_timestamp())
  WHERE s."id" = claimed."id";

  RETURN QUERY
  SELECT s."id", s."leaseToken", s."leaseExpiresAt"
  FROM public."UploadSlot" AS s
  WHERE s."id" = claimed."id";
END
$$;

CREATE OR REPLACE FUNCTION public.proofpilot_release_upload_slot(
  p_slot_id INTEGER,
  p_owner_user_id UUID,
  p_lease_token UUID
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF p_owner_user_id IS NULL
     OR p_owner_user_id IS DISTINCT FROM public.proofpilot_current_user_id()
     OR p_slot_id IS NULL
     OR p_lease_token IS NULL THEN
    RAISE EXCEPTION 'invalid upload slot release';
  END IF;

  UPDATE public."UploadSlot" AS s
  SET "leaseToken" = NULL,
      "leaseOwnerUserId" = NULL,
      "leaseExpiresAt" = NULL,
      "leaseAcquiredAt" = NULL,
      "updatedAt" = timezone('UTC', clock_timestamp())
  WHERE s."id" = p_slot_id
    AND s."leaseOwnerUserId" = p_owner_user_id
    AND s."leaseToken" = p_lease_token;

  RETURN FOUND;
END
$$;

REVOKE ALL ON FUNCTION public.proofpilot_acquire_upload_slot(UUID, UUID, INTEGER) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.proofpilot_release_upload_slot(INTEGER, UUID, UUID) FROM PUBLIC;
REVOKE ALL ON TABLE public."UploadSlot" FROM PUBLIC;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'proofpilot_runtime'
  ) THEN
    RAISE EXCEPTION 'proofpilot_runtime must exist before upload-slot functions are granted';
  END IF;
  EXECUTE 'REVOKE ALL ON TABLE public."UploadSlot" FROM proofpilot_runtime';

  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON TABLE public."UploadSlot" FROM anon';
    EXECUTE 'REVOKE ALL ON FUNCTION public.proofpilot_acquire_upload_slot(UUID, UUID, INTEGER) FROM anon';
    EXECUTE 'REVOKE ALL ON FUNCTION public.proofpilot_release_upload_slot(INTEGER, UUID, UUID) FROM anon';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE ALL ON TABLE public."UploadSlot" FROM authenticated';
    EXECUTE 'REVOKE ALL ON FUNCTION public.proofpilot_acquire_upload_slot(UUID, UUID, INTEGER) FROM authenticated';
    EXECUTE 'REVOKE ALL ON FUNCTION public.proofpilot_release_upload_slot(INTEGER, UUID, UUID) FROM authenticated';
  END IF;
END
$$;

REVOKE ALL ON FUNCTION public.proofpilot_acquire_upload_slot(UUID, UUID, INTEGER)
  FROM proofpilot_runtime;
REVOKE ALL ON FUNCTION public.proofpilot_release_upload_slot(INTEGER, UUID, UUID)
  FROM proofpilot_runtime;
GRANT EXECUTE ON FUNCTION public.proofpilot_acquire_upload_slot(UUID, UUID, INTEGER)
  TO proofpilot_runtime;
GRANT EXECUTE ON FUNCTION public.proofpilot_release_upload_slot(INTEGER, UUID, UUID)
  TO proofpilot_runtime;

DO $$
DECLARE
  function_signature TEXT;
  function_owner OID;
BEGIN
  FOREACH function_signature IN ARRAY ARRAY[
    'public.proofpilot_acquire_upload_slot(uuid,uuid,integer)',
    'public.proofpilot_release_upload_slot(integer,uuid,uuid)'
  ] LOOP
    SELECT p.proowner INTO function_owner
    FROM pg_catalog.pg_proc AS p
    WHERE p.oid = to_regprocedure(function_signature);

    IF function_owner IS DISTINCT FROM (SELECT oid FROM pg_catalog.pg_roles WHERE rolname = current_user)
       OR NOT EXISTS (
         SELECT 1
         FROM pg_catalog.pg_proc AS p
         WHERE p.oid = to_regprocedure(function_signature)
           AND p.prosecdef
           AND p.proconfig @> ARRAY['search_path=pg_catalog, pg_temp']::TEXT[]
       )
       OR has_function_privilege('proofpilot_runtime', function_signature, 'EXECUTE')
         IS DISTINCT FROM TRUE THEN
      RAISE EXCEPTION 'Upload-slot function owner, SECURITY DEFINER settings, or runtime EXECUTE grant is invalid: %', function_signature;
    END IF;

    IF EXISTS (
      SELECT 1
      FROM pg_catalog.pg_proc AS p
      CROSS JOIN LATERAL aclexplode(
        COALESCE(p.proacl, acldefault('f', p.proowner))
      ) AS acl
      WHERE p.oid = to_regprocedure(function_signature)
        AND acl.grantee = 0
        AND acl.privilege_type = 'EXECUTE'
    ) THEN
      RAISE EXCEPTION 'PUBLIC must not execute upload-slot function: %', function_signature;
    END IF;

    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'anon')
       AND has_function_privilege('anon', function_signature, 'EXECUTE') THEN
      RAISE EXCEPTION 'anon must not execute upload-slot function: %', function_signature;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'authenticated')
       AND has_function_privilege('authenticated', function_signature, 'EXECUTE') THEN
      RAISE EXCEPTION 'authenticated must not execute upload-slot function: %', function_signature;
    END IF;
  END LOOP;
END
$$;

COMMENT ON FUNCTION public.proofpilot_acquire_upload_slot(UUID, UUID, INTEGER)
  IS 'Acquires one of three global upload slots only for the transaction-local authenticated user.';
COMMENT ON FUNCTION public.proofpilot_release_upload_slot(INTEGER, UUID, UUID)
  IS 'Releases a global upload slot only for the transaction-local authenticated user and exact lease token.';

COMMIT;
