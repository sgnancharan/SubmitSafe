-- SUBMITSAFE Stage 3 (Proposed Additive Migration — Local Only, Not Applied)
-- Adds monotonic generations and server-side stale-worker fencing for both
-- application analysis locks and document extraction locks.
--
-- Keeps existing migrations 202612290001..202612300006 untouched.

-- ============================================================================
-- 1. Analysis Lock Generation, Renewal & Fenced Persistence
-- ============================================================================

ALTER TABLE public.application_analysis_locks
  ADD COLUMN lock_generation bigint NOT NULL DEFAULT 1 CHECK (
    lock_generation >= 1
  );

CREATE OR REPLACE FUNCTION public.acquire_application_analysis_lock(
  p_application_id uuid,
  p_user_id uuid,
  p_lock_token uuid,
  p_lease_seconds integer DEFAULT 180
)
RETURNS TABLE (
  acquired boolean,
  expires_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_expires_at timestamptz;
  v_acquired_token uuid;
BEGIN
  IF p_application_id IS NULL OR p_user_id IS NULL OR p_lock_token IS NULL THEN
    RAISE EXCEPTION 'Application ID, user ID, and lock token are required.'
      USING ERRCODE = '22023';
  END IF;

  IF p_lease_seconds IS NULL OR p_lease_seconds < 10 OR p_lease_seconds > 900 THEN
    RAISE EXCEPTION 'Lease duration must be between 10 and 900 seconds.'
      USING ERRCODE = '22023';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.applications a
    WHERE a.id = p_application_id
      AND a.user_id = p_user_id
  ) THEN
    RAISE EXCEPTION 'Application not found or not owned by user.'
      USING ERRCODE = '42501';
  END IF;

  v_expires_at := now() + make_interval(secs => p_lease_seconds);

  INSERT INTO public.application_analysis_locks AS l (
    application_id,
    user_id,
    lock_token,
    acquired_at,
    expires_at,
    lock_generation
  )
  VALUES (
    p_application_id,
    p_user_id,
    p_lock_token,
    now(),
    v_expires_at,
    1
  )
  ON CONFLICT (application_id) DO UPDATE
    SET
      user_id = EXCLUDED.user_id,
      lock_token = EXCLUDED.lock_token,
      acquired_at = EXCLUDED.acquired_at,
      expires_at = EXCLUDED.expires_at,
      lock_generation = l.lock_generation + 1
    WHERE l.expires_at <= now()
  RETURNING l.lock_token, l.expires_at
  INTO v_acquired_token, expires_at;

  IF v_acquired_token = p_lock_token THEN
    acquired := true;
    RETURN NEXT;
    RETURN;
  END IF;

  SELECT l.expires_at
  INTO expires_at
  FROM public.application_analysis_locks l
  WHERE l.application_id = p_application_id;

  acquired := false;
  RETURN NEXT;
END;
$$;

CREATE OR REPLACE FUNCTION public.renew_application_analysis_lock(
  p_application_id uuid,
  p_user_id uuid,
  p_lock_token uuid,
  p_lease_seconds integer DEFAULT 180
)
RETURNS TABLE (
  valid boolean,
  lock_generation bigint,
  expires_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_next_expires timestamptz;
  v_gen bigint;
BEGIN
  IF p_application_id IS NULL OR p_user_id IS NULL OR p_lock_token IS NULL THEN
    valid := false;
    lock_generation := NULL;
    expires_at := NULL;
    RETURN NEXT;
    RETURN;
  END IF;

  IF p_lease_seconds IS NULL OR p_lease_seconds < 10 OR p_lease_seconds > 900 THEN
    RAISE EXCEPTION 'Lease duration must be between 10 and 900 seconds.'
      USING ERRCODE = '22023';
  END IF;

  v_next_expires := now() + make_interval(secs => p_lease_seconds);

  UPDATE public.application_analysis_locks l
  SET expires_at = v_next_expires
  WHERE l.application_id = p_application_id
    AND l.user_id = p_user_id
    AND l.lock_token = p_lock_token
    AND l.expires_at > now()
  RETURNING l.lock_generation, l.expires_at
  INTO v_gen, expires_at;

  IF v_gen IS NOT NULL THEN
    valid := true;
    lock_generation := v_gen;
  ELSE
    valid := false;
    lock_generation := NULL;
    expires_at := NULL;
  END IF;

  RETURN NEXT;
END;
$$;

CREATE OR REPLACE FUNCTION public.persist_fenced_verification_run(
  p_application_id uuid,
  p_user_id uuid,
  p_lock_token uuid,
  p_overall_readiness text,
  p_readiness_score integer,
  p_score_breakdown jsonb,
  p_summary text,
  p_findings jsonb,
  p_invalidate_previous boolean,
  p_application_status text
)
RETURNS TABLE (
  verification_run_id uuid,
  invalidated_run_count integer,
  findings jsonb
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_current_token uuid;
  v_now timestamptz := now();
  v_run_id uuid;
  v_invalidated integer := 0;
  v_findings_out jsonb := '[]'::jsonb;
BEGIN
  IF p_findings IS NULL OR jsonb_typeof(p_findings) <> 'array' THEN
    RAISE EXCEPTION 'Findings payload must be a JSON array.'
      USING ERRCODE = '22023';
  END IF;

  -- Lock the active lease row inside this transaction so a concurrent or expired
  -- worker can never race between ownership verification and writes.
  SELECT l.lock_token
  INTO v_current_token
  FROM public.application_analysis_locks l
  WHERE l.application_id = p_application_id
    AND l.user_id = p_user_id
    AND l.lock_token = p_lock_token
    AND l.expires_at > v_now
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'STALE_ANALYSIS_LOCK'
      USING ERRCODE = '40001';
  END IF;

  INSERT INTO public.verification_runs (
    application_id,
    user_id,
    status,
    overall_readiness,
    readiness_score,
    score_breakdown,
    is_stale,
    summary,
    created_at,
    completed_at
  )
  VALUES (
    p_application_id,
    p_user_id,
    'completed',
    p_overall_readiness,
    p_readiness_score,
    p_score_breakdown,
    false,
    p_summary,
    v_now,
    v_now
  )
  RETURNING id INTO v_run_id;

  IF jsonb_array_length(p_findings) > 0 THEN
    WITH inserted AS (
      INSERT INTO public.verification_findings (
        verification_run_id,
        document_id,
        requirement_template_id,
        finding_type,
        severity,
        description,
        evidence,
        suggested_action,
        user_review_status
      )
      SELECT
        v_run_id,
        NULLIF(elem ->> 'documentId', '')::uuid,
        NULLIF(elem ->> 'requirementTemplateId', '')::uuid,
        elem ->> 'findingType',
        elem ->> 'severity',
        elem ->> 'description',
        COALESCE(elem -> 'evidence', '{}'::jsonb),
        COALESCE(elem ->> 'suggestedAction', ''),
        'pending'
      FROM jsonb_array_elements(p_findings) AS elem
      RETURNING
        id,
        verification_run_id,
        document_id,
        requirement_template_id,
        finding_type,
        severity,
        description,
        evidence,
        suggested_action,
        user_review_status,
        created_at
    )
    SELECT COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'id', i.id,
          'verification_run_id', i.verification_run_id,
          'document_id', i.document_id,
          'requirement_template_id', i.requirement_template_id,
          'finding_type', i.finding_type,
          'severity', i.severity,
          'description', i.description,
          'evidence', i.evidence,
          'suggested_action', i.suggested_action,
          'user_review_status', i.user_review_status,
          'created_at', i.created_at
        )
      ),
      '[]'::jsonb
    )
    INTO v_findings_out
    FROM inserted i;
  END IF;

  IF p_invalidate_previous THEN
    WITH updated_runs AS (
      UPDATE public.verification_runs vr
      SET is_stale = true,
          invalidated_at = v_now
      WHERE vr.application_id = p_application_id
        AND vr.user_id = p_user_id
        AND vr.is_stale = false
        AND vr.id <> v_run_id
      RETURNING vr.id
    )
    SELECT count(*)::integer INTO v_invalidated FROM updated_runs;
  END IF;

  UPDATE public.applications a
  SET status = p_application_status
  WHERE a.id = p_application_id
    AND a.user_id = p_user_id;

  verification_run_id := v_run_id;
  invalidated_run_count := v_invalidated;
  findings := v_findings_out;
  RETURN NEXT;
END;
$$;

-- ============================================================================
-- 2. Document Extraction Token, Generation & Fenced Persistence
-- ============================================================================

ALTER TABLE public.documents
  ADD COLUMN processing_token uuid,
  ADD COLUMN processing_generation bigint NOT NULL DEFAULT 0 CHECK (
    processing_generation >= 0
  );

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

  UPDATE public.documents d
  SET
    processing_status = 'processing',
    processing_started_at = now(),
    processing_token = p_processing_token,
    processing_generation = d.processing_generation + 1
  WHERE d.id = p_document_id
    AND d.user_id = p_user_id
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

CREATE OR REPLACE FUNCTION public.renew_document_extraction_lock(
  p_document_id uuid,
  p_user_id uuid,
  p_processing_token uuid,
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
  IF p_document_id IS NULL OR p_user_id IS NULL OR p_processing_token IS NULL THEN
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
    AND d.processing_status = 'processing'
    AND d.processing_token = p_processing_token
    AND d.processing_started_at IS NOT NULL
    AND d.processing_started_at > now() - make_interval(secs => p_lease_seconds)
  RETURNING d.id INTO v_updated_id;

  RETURN v_updated_id IS NOT NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.complete_document_extraction_fenced(
  p_document_id uuid,
  p_user_id uuid,
  p_processing_token uuid,
  p_document_type text,
  p_next_status text,
  p_persist_extraction boolean,
  p_extracted_data jsonb,
  p_extraction_model text
)
RETURNS TABLE (
  extraction_result_id uuid
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_current_token uuid;
  v_ext_id uuid := NULL;
BEGIN
  SELECT d.processing_token
  INTO v_current_token
  FROM public.documents d
  WHERE d.id = p_document_id
    AND d.user_id = p_user_id
    AND d.processing_status = 'processing'
    AND d.processing_token = p_processing_token
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'STALE_EXTRACTION_LOCK'
      USING ERRCODE = '40001';
  END IF;

  IF p_persist_extraction THEN
    INSERT INTO public.extraction_results (
      document_id,
      extracted_data,
      extraction_model,
      extraction_status
    )
    VALUES (
      p_document_id,
      COALESCE(p_extracted_data, '{}'::jsonb),
      p_extraction_model,
      'succeeded'
    )
    RETURNING id INTO v_ext_id;
  END IF;

  UPDATE public.documents d
  SET
    document_type = p_document_type,
    processing_status = p_next_status,
    processing_started_at = NULL,
    processing_token = NULL
  WHERE d.id = p_document_id
    AND d.user_id = p_user_id
    AND d.processing_token = p_processing_token;

  extraction_result_id := v_ext_id;
  RETURN NEXT;
END;
$$;

CREATE OR REPLACE FUNCTION public.fail_document_extraction_fenced(
  p_document_id uuid,
  p_user_id uuid,
  p_processing_token uuid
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
    processing_status = 'failed',
    processing_started_at = NULL,
    processing_token = NULL
  WHERE d.id = p_document_id
    AND d.user_id = p_user_id
    AND d.processing_status = 'processing'
    AND d.processing_token = p_processing_token
  RETURNING d.id INTO v_updated_id;

  RETURN v_updated_id IS NOT NULL;
END;
$$;

-- ============================================================================
-- 3. Restrict All Fencing RPCs Strictly to `service_role`
-- ============================================================================

REVOKE ALL ON FUNCTION public.acquire_application_analysis_lock(uuid, uuid, uuid, integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.acquire_application_analysis_lock(uuid, uuid, uuid, integer)
  TO service_role;

REVOKE ALL ON FUNCTION public.renew_application_analysis_lock(uuid, uuid, uuid, integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.renew_application_analysis_lock(uuid, uuid, uuid, integer)
  TO service_role;

REVOKE ALL ON FUNCTION public.persist_fenced_verification_run(uuid, uuid, uuid, text, integer, jsonb, text, jsonb, boolean, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.persist_fenced_verification_run(uuid, uuid, uuid, text, integer, jsonb, text, jsonb, boolean, text)
  TO service_role;

REVOKE ALL ON FUNCTION public.claim_document_extraction_lock(uuid, uuid, uuid, integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_document_extraction_lock(uuid, uuid, uuid, integer)
  TO service_role;

REVOKE ALL ON FUNCTION public.renew_document_extraction_lock(uuid, uuid, uuid, integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.renew_document_extraction_lock(uuid, uuid, uuid, integer)
  TO service_role;

REVOKE ALL ON FUNCTION public.complete_document_extraction_fenced(uuid, uuid, uuid, text, text, boolean, jsonb, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.complete_document_extraction_fenced(uuid, uuid, uuid, text, text, boolean, jsonb, text)
  TO service_role;

REVOKE ALL ON FUNCTION public.fail_document_extraction_fenced(uuid, uuid, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fail_document_extraction_fenced(uuid, uuid, uuid)
  TO service_role;
