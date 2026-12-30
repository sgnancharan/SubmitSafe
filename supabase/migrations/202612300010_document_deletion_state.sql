-- SUBMITSAFE BH-01 Permanent Fix (Local Only — Not Applied Remotely)
-- Introduces durable `deleting` lifecycle state on `public.documents` so that
-- once deletion or replacement starts, a document can NEVER become extractable
-- again even if an ambiguous Storage DELETE request commits much later.
--
-- Keeps existing migrations 202612290001..202612300009 untouched.

-- ============================================================================
-- 1. Extend `documents.processing_status` CHECK Constraint with `deleting`
-- ============================================================================

ALTER TABLE public.documents
  DROP CONSTRAINT IF EXISTS documents_processing_status_check;

ALTER TABLE public.documents
  ADD CONSTRAINT documents_processing_status_check CHECK (
    processing_status IN (
      'pending_upload',
      'uploaded',
      'processing',
      'extracted',
      'failed',
      'deleting'
    )
  );

CREATE INDEX IF NOT EXISTS idx_documents_deleting
  ON public.documents (user_id, application_id, processing_started_at)
  WHERE processing_status = 'deleting';

-- ============================================================================
-- 2. Harden `claim_document_extraction_lock` Against `deleting` Permanently
-- ============================================================================

CREATE OR REPLACE FUNCTION public.claim_document_extraction_lock(
  p_document_id uuid,
  p_user_id uuid,
  p_processing_token uuid,
  p_lease_seconds integer DEFAULT 180
)
RETURNS TABLE (
  claimed boolean,
  processing_generation bigint,
  processing_started_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_stale_cutoff timestamptz;
  v_claimed_token uuid;
BEGIN
  IF p_document_id IS NULL OR p_user_id IS NULL OR p_processing_token IS NULL THEN
    RAISE EXCEPTION 'Document ID, user ID, and processing token are required.'
      USING ERRCODE = '22023';
  END IF;

  IF p_lease_seconds IS NULL OR p_lease_seconds < 10 OR p_lease_seconds > 900 THEN
    RAISE EXCEPTION 'Lease duration must be between 10 and 900 seconds.'
      USING ERRCODE = '22023';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.documents d
    WHERE d.id = p_document_id
      AND d.user_id = p_user_id
  ) THEN
    RAISE EXCEPTION 'Document not found or not owned by user.'
      USING ERRCODE = '42501';
  END IF;

  v_stale_cutoff := now() - make_interval(secs => p_lease_seconds);

  -- Permanently reject documents in `deleting`, regardless of lease age.
  UPDATE public.documents d
  SET
    processing_status = 'processing',
    processing_started_at = now(),
    processing_token = p_processing_token,
    processing_generation = d.processing_generation + 1
  WHERE d.id = p_document_id
    AND d.user_id = p_user_id
    AND d.processing_status <> 'deleting'
    AND (
      d.processing_status <> 'processing'
      OR (
        d.processing_started_at IS NOT NULL
        AND d.processing_started_at <= v_stale_cutoff
      )
    )
  RETURNING d.processing_token, d.processing_generation, d.processing_started_at
  INTO v_claimed_token, processing_generation, processing_started_at;

  IF v_claimed_token = p_processing_token THEN
    claimed := true;
    RETURN NEXT;
    RETURN;
  END IF;

  SELECT d.processing_generation, d.processing_started_at
  INTO processing_generation, processing_started_at
  FROM public.documents d
  WHERE d.id = p_document_id;

  claimed := false;
  RETURN NEXT;
END;
$$;

-- ============================================================================
-- 3. Durable Deletion State Fencing RPCs (`service_role` Only)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.begin_document_deletion_fenced(
  p_document_id uuid,
  p_user_id uuid,
  p_deletion_token uuid,
  p_lease_seconds integer DEFAULT 180
)
RETURNS TABLE (
  claimed boolean,
  current_status text,
  processing_generation bigint,
  processing_started_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_stale_cutoff timestamptz;
  v_claimed_token uuid;
BEGIN
  IF p_document_id IS NULL OR p_user_id IS NULL OR p_deletion_token IS NULL THEN
    RAISE EXCEPTION 'Document ID, user ID, and deletion token are required.'
      USING ERRCODE = '22023';
  END IF;

  IF p_lease_seconds IS NULL OR p_lease_seconds < 10 OR p_lease_seconds > 900 THEN
    RAISE EXCEPTION 'Lease duration must be between 10 and 900 seconds.'
      USING ERRCODE = '22023';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.documents d
    WHERE d.id = p_document_id
      AND d.user_id = p_user_id
  ) THEN
    RAISE EXCEPTION 'Document not found or not owned by user.'
      USING ERRCODE = '42501';
  END IF;

  v_stale_cutoff := now() - make_interval(secs => p_lease_seconds);

  -- Atomically transition eligible documents into durable `deleting` state, or
  -- reclaim a released/expired `deleting` attempt for safe DELETE retry.
  UPDATE public.documents d
  SET
    processing_status = 'deleting',
    processing_started_at = now(),
    processing_token = p_deletion_token,
    processing_generation = d.processing_generation + 1
  WHERE d.id = p_document_id
    AND d.user_id = p_user_id
    AND (
      d.processing_status NOT IN ('processing', 'deleting')
      OR (
        d.processing_status = 'processing'
        AND d.processing_started_at IS NOT NULL
        AND d.processing_started_at <= v_stale_cutoff
      )
      OR (
        d.processing_status = 'deleting'
        AND (
          d.processing_token IS NULL
          OR d.processing_started_at IS NULL
          OR d.processing_started_at <= v_stale_cutoff
        )
      )
    )
  RETURNING
    d.processing_token,
    d.processing_status,
    d.processing_generation,
    d.processing_started_at
  INTO v_claimed_token, current_status, processing_generation, processing_started_at;

  IF v_claimed_token = p_deletion_token THEN
    claimed := true;
    RETURN NEXT;
    RETURN;
  END IF;

  SELECT d.processing_status, d.processing_generation, d.processing_started_at
  INTO current_status, processing_generation, processing_started_at
  FROM public.documents d
  WHERE d.id = p_document_id;

  claimed := false;
  RETURN NEXT;
END;
$$;

CREATE OR REPLACE FUNCTION public.renew_document_deletion_lock(
  p_document_id uuid,
  p_user_id uuid,
  p_deletion_token uuid,
  p_lease_seconds integer DEFAULT 180
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_updated_id uuid;
BEGIN
  IF p_document_id IS NULL OR p_user_id IS NULL OR p_deletion_token IS NULL THEN
    RETURN false;
  END IF;

  IF p_lease_seconds IS NULL OR p_lease_seconds < 10 OR p_lease_seconds > 900 THEN
    RAISE EXCEPTION 'Lease duration must be between 10 and 900 seconds.'
      USING ERRCODE = '22023';
  END IF;

  UPDATE public.documents d
  SET processing_started_at = now()
  WHERE d.id = p_document_id
    AND d.user_id = p_user_id
    AND d.processing_status = 'deleting'
    AND d.processing_token = p_deletion_token
    AND d.processing_started_at IS NOT NULL
    AND d.processing_started_at > now() - make_interval(secs => p_lease_seconds)
  RETURNING d.id INTO v_updated_id;

  RETURN v_updated_id IS NOT NULL;
END;
$$;

-- Releases the deletion lease token on definitive failure so DELETE can be
-- retried immediately, while keeping `processing_status = 'deleting'` forever.
CREATE OR REPLACE FUNCTION public.release_document_deletion_lock_fenced(
  p_document_id uuid,
  p_user_id uuid,
  p_deletion_token uuid
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_updated_id uuid;
BEGIN
  UPDATE public.documents d
  SET
    processing_started_at = NULL,
    processing_token = NULL
  WHERE d.id = p_document_id
    AND d.user_id = p_user_id
    AND d.processing_status = 'deleting'
    AND d.processing_token = p_deletion_token
  RETURNING d.id INTO v_updated_id;

  RETURN v_updated_id IS NOT NULL;
END;
$$;

-- ============================================================================
-- 4. Restrict All Deletion & Extraction RPCs Strictly to `service_role`
-- ============================================================================

REVOKE ALL ON FUNCTION public.claim_document_extraction_lock(uuid, uuid, uuid, integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_document_extraction_lock(uuid, uuid, uuid, integer)
  TO service_role;

REVOKE ALL ON FUNCTION public.begin_document_deletion_fenced(uuid, uuid, uuid, integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.begin_document_deletion_fenced(uuid, uuid, uuid, integer)
  TO service_role;

REVOKE ALL ON FUNCTION public.renew_document_deletion_lock(uuid, uuid, uuid, integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.renew_document_deletion_lock(uuid, uuid, uuid, integer)
  TO service_role;

REVOKE ALL ON FUNCTION public.release_document_deletion_lock_fenced(uuid, uuid, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.release_document_deletion_lock_fenced(uuid, uuid, uuid)
  TO service_role;
