-- SUBMITSAFE Phase 7: Non-Destructive Document Replacement History (Hardened)
-- Local additive migration ONLY — DO NOT apply to production without explicit approval.
--
-- Keeps existing migrations 202612290001..202612310013 completely untouched.
--
-- Why this migration is needed:
--   Allows replacing an uploaded document while preserving the previous document
--   record and private Storage object for auditability, lineage display, and safe
--   rollback/review — with atomic race protection, self-reference prevention,
--   and circular-chain protection.
--
-- Security model:
--   - Preserves BH-01 column-level DML lockdown on `public.documents`.
--   - `authenticated` receives SELECT only on the 3 new safe metadata columns.
--   - `processing_token` and `processing_generation` remain hidden.
--   - Direct authenticated UPDATE/DELETE remains revoked; replacement updates
--     run strictly through `replace_document_non_destructive_fenced` (`service_role`
--     only) after JWT + RLS ownership checks in Edge Functions.

ALTER TABLE public.documents
  ADD COLUMN IF NOT EXISTS is_active boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS replaced_by_document_id uuid REFERENCES public.documents(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS replaced_at timestamptz;

ALTER TABLE public.documents
  DROP CONSTRAINT IF EXISTS chk_documents_replacement_state;

ALTER TABLE public.documents
  ADD CONSTRAINT chk_documents_replacement_state CHECK (
    (replaced_by_document_id IS NULL OR replaced_by_document_id <> id)
    AND (
      (is_active = true AND replaced_by_document_id IS NULL AND replaced_at IS NULL)
      OR (is_active = false)
    )
  );

CREATE INDEX IF NOT EXISTS idx_documents_app_active
  ON public.documents (application_id, is_active, uploaded_at DESC);

CREATE INDEX IF NOT EXISTS idx_documents_replaced_by
  ON public.documents (replaced_by_document_id)
  WHERE replaced_by_document_id IS NOT NULL;

GRANT SELECT (
  is_active,
  replaced_by_document_id,
  replaced_at
) ON public.documents TO authenticated;

-- ============================================================================
-- Atomic Non-Destructive Replacement RPC (`service_role` Only)
-- ============================================================================
-- Prevents:
--   1. Self-referencing replacement (`old = new`).
--   2. Cross-user or cross-application replacement.
--   3. Concurrent conflicting replacements (`FOR UPDATE` in deterministic UUID order).
--   4. Circular replacement chains (`new -> ... -> old`).
-- Supports:
--   - Idempotent retries when `old` is already replaced by `new`.
--   - Clearing stale `is_user_confirmed` flags on `old`'s match rows without
--     deleting any historical document, match row, or Storage object.

CREATE OR REPLACE FUNCTION public.replace_document_non_destructive_fenced(
  p_application_id uuid,
  p_user_id uuid,
  p_old_document_id uuid,
  p_new_document_id uuid
)
RETURNS TABLE (
  replaced boolean,
  already_replaced boolean,
  conflict_reason text,
  replaced_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_first_id uuid;
  v_second_id uuid;
  v_old public.documents%ROWTYPE;
  v_new public.documents%ROWTYPE;
  v_cursor uuid;
  v_hops integer := 0;
  v_now timestamptz := now();
BEGIN
  IF p_application_id IS NULL OR p_user_id IS NULL OR p_old_document_id IS NULL OR p_new_document_id IS NULL THEN
    RAISE EXCEPTION 'Application ID, user ID, old document ID, and new document ID are required.'
      USING ERRCODE = '22023';
  END IF;

  IF p_old_document_id = p_new_document_id THEN
    replaced := false;
    already_replaced := false;
    conflict_reason := 'self_reference';
    replaced_at := NULL;
    RETURN NEXT;
    RETURN;
  END IF;

  -- Lock rows in deterministic UUID order to prevent deadlocks under concurrent calls.
  IF p_old_document_id < p_new_document_id THEN
    v_first_id := p_old_document_id;
    v_second_id := p_new_document_id;
  ELSE
    v_first_id := p_new_document_id;
    v_second_id := p_old_document_id;
  END IF;

  PERFORM 1
  FROM public.documents d
  WHERE d.id IN (v_first_id, v_second_id)
  ORDER BY d.id
  FOR UPDATE;

  SELECT * INTO v_old
  FROM public.documents d
  WHERE d.id = p_old_document_id
    AND d.user_id = p_user_id
    AND d.application_id = p_application_id;

  SELECT * INTO v_new
  FROM public.documents d
  WHERE d.id = p_new_document_id
    AND d.user_id = p_user_id
    AND d.application_id = p_application_id;

  IF NOT FOUND OR v_old.id IS NULL OR v_new.id IS NULL THEN
    replaced := false;
    already_replaced := false;
    conflict_reason := 'not_found';
    replaced_at := NULL;
    RETURN NEXT;
    RETURN;
  END IF;

  IF v_old.processing_status = 'deleting' OR v_new.processing_status = 'deleting' THEN
    replaced := false;
    already_replaced := false;
    conflict_reason := 'document_deleting';
    replaced_at := NULL;
    RETURN NEXT;
    RETURN;
  END IF;

  -- Idempotent retry when the exact same replacement already succeeded.
  IF v_old.is_active = false AND v_old.replaced_by_document_id = p_new_document_id THEN
    replaced := true;
    already_replaced := true;
    conflict_reason := NULL;
    replaced_at := v_old.replaced_at;
    RETURN NEXT;
    RETURN;
  END IF;

  -- Reject concurrent/competing replacement of an already superseded document.
  IF v_old.is_active = false THEN
    replaced := false;
    already_replaced := false;
    conflict_reason := 'already_replaced';
    replaced_at := v_old.replaced_at;
    RETURN NEXT;
    RETURN;
  END IF;

  -- Prevent circular replacement chains by walking forward from p_new_document_id.
  v_cursor := v_new.replaced_by_document_id;
  WHILE v_cursor IS NOT NULL AND v_hops < 50 LOOP
    IF v_cursor = p_old_document_id THEN
      replaced := false;
      already_replaced := false;
      conflict_reason := 'circular_chain';
      replaced_at := NULL;
      RETURN NEXT;
      RETURN;
    END IF;

    SELECT d.replaced_by_document_id INTO v_cursor
    FROM public.documents d
    WHERE d.id = v_cursor
      AND d.user_id = p_user_id
      AND d.application_id = p_application_id;

    v_hops := v_hops + 1;
  END LOOP;

  UPDATE public.documents d
  SET
    is_active = false,
    replaced_by_document_id = p_new_document_id,
    replaced_at = v_now
  WHERE d.id = p_old_document_id
    AND d.user_id = p_user_id
    AND d.application_id = p_application_id;

  -- Clear user confirmation flags on superseded document match rows while preserving history.
  UPDATE public.requirement_document_matches m
  SET
    is_user_confirmed = false,
    confirmed_at = NULL
  WHERE m.document_id = p_old_document_id
    AND m.user_id = p_user_id
    AND m.application_id = p_application_id;

  replaced := true;
  already_replaced := false;
  conflict_reason := NULL;
  replaced_at := v_now;
  RETURN NEXT;
END;
$$;

REVOKE ALL ON FUNCTION public.replace_document_non_destructive_fenced(uuid, uuid, uuid, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.replace_document_non_destructive_fenced(uuid, uuid, uuid, uuid)
  TO service_role;
