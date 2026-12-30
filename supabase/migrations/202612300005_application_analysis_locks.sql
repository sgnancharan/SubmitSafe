-- SUBMITSAFE Stage 2 (Proposed Additive Migration — Local Only, Not Applied)
-- Adds application-level concurrency control for `/analyze` and `/revalidate`:
--   1. `public.application_analysis_locks` table (at most 1 active lease row per application).
--   2. Atomic `public.acquire_application_analysis_lock` RPC with server-side lease expiry recovery.
--   3. Token-verified `public.release_application_analysis_lock` RPC preventing stale releases.
--
-- Keeps existing migrations 202612290001..202612290004 untouched.

-- ============================================================================
-- 1. Application Analysis Lock Table (Server-Controlled)
-- ============================================================================

CREATE TABLE public.application_analysis_locks (
  application_id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  lock_token uuid NOT NULL,
  acquired_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL CHECK (expires_at > acquired_at),
  CONSTRAINT fk_analysis_locks_application_owner
    FOREIGN KEY (application_id, user_id)
    REFERENCES public.applications(id, user_id)
    ON DELETE CASCADE
);

CREATE INDEX idx_application_analysis_locks_expires_at
  ON public.application_analysis_locks (expires_at);

ALTER TABLE public.application_analysis_locks ENABLE ROW LEVEL SECURITY;

-- Internal server synchronization table: deny all PostgREST access for PUBLIC,
-- anon, and authenticated callers. Mutations occur strictly via SECURITY DEFINER
-- RPCs invoked by `service_role` after JWT + RLS ownership checks.
REVOKE ALL ON public.application_analysis_locks FROM PUBLIC, anon, authenticated;

-- ============================================================================
-- 2. Atomic Lock Acquisition & Lease Recovery RPC
-- ============================================================================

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

  -- Defense-in-depth: confirm target application exists and is owned by p_user_id.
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

  -- Atomic insert-or-reclaim-expired-lease serialized by PRIMARY KEY (application_id).
  INSERT INTO public.application_analysis_locks AS l (
    application_id,
    user_id,
    lock_token,
    acquired_at,
    expires_at
  )
  VALUES (
    p_application_id,
    p_user_id,
    p_lock_token,
    now(),
    v_expires_at
  )
  ON CONFLICT (application_id) DO UPDATE
    SET
      user_id = EXCLUDED.user_id,
      lock_token = EXCLUDED.lock_token,
      acquired_at = EXCLUDED.acquired_at,
      expires_at = EXCLUDED.expires_at
    WHERE l.expires_at <= now()
  RETURNING l.lock_token, l.expires_at
  INTO v_acquired_token, expires_at;

  IF v_acquired_token = p_lock_token THEN
    acquired := true;
    RETURN NEXT;
    RETURN;
  END IF;

  -- Active non-expired lock held by another operation.
  SELECT l.expires_at
  INTO expires_at
  FROM public.application_analysis_locks l
  WHERE l.application_id = p_application_id;

  acquired := false;
  RETURN NEXT;
END;
$$;

-- ============================================================================
-- 3. Token-Verified Lock Release RPC
-- ============================================================================

CREATE OR REPLACE FUNCTION public.release_application_analysis_lock(
  p_application_id uuid,
  p_user_id uuid,
  p_lock_token uuid
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_deleted_id uuid;
BEGIN
  IF p_application_id IS NULL OR p_user_id IS NULL OR p_lock_token IS NULL THEN
    RETURN false;
  END IF;

  -- Only the current lock owner with matching user_id and lock_token can release.
  DELETE FROM public.application_analysis_locks l
  WHERE l.application_id = p_application_id
    AND l.user_id = p_user_id
    AND l.lock_token = p_lock_token
  RETURNING l.application_id INTO v_deleted_id;

  RETURN v_deleted_id IS NOT NULL;
END;
$$;

-- ============================================================================
-- 4. Restrict RPC Execution Strictly to `service_role`
-- ============================================================================

REVOKE ALL ON FUNCTION public.acquire_application_analysis_lock(uuid, uuid, uuid, integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.acquire_application_analysis_lock(uuid, uuid, uuid, integer)
  TO service_role;

REVOKE ALL ON FUNCTION public.release_application_analysis_lock(uuid, uuid, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.release_application_analysis_lock(uuid, uuid, uuid)
  TO service_role;
