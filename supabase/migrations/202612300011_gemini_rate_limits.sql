-- SUBMITSAFE BH-02: Lightweight Per-User Gemini Rate Limiting (Local Only)
-- Enforces atomic multi-bucket fixed-window limits across Edge Function
-- instances using PostgreSQL exclusively (no external Redis/cron required).
--
-- Keeps existing migrations 202612290001..202612300010 untouched.

-- ============================================================================
-- 1. Rate-Limit Counter Table (Internal Server State — No Client Access)
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.gemini_rate_limits (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  bucket text NOT NULL CHECK (
    bucket IN (
      'gemini_user_min',
      'gemini_user_day',
      'gemini_assistant',
      'gemini_extract'
    )
  ),
  window_start timestamptz NOT NULL,
  request_count integer NOT NULL DEFAULT 1 CHECK (request_count >= 1),
  PRIMARY KEY (user_id, bucket, window_start)
);

CREATE INDEX IF NOT EXISTS idx_gemini_rate_limits_user_window
  ON public.gemini_rate_limits (user_id, window_start);

ALTER TABLE public.gemini_rate_limits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.gemini_rate_limits FROM PUBLIC, anon, authenticated;

-- ============================================================================
-- 2. Atomic Multi-Bucket Rate-Limit RPC (`service_role` Only)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.consume_gemini_rate_limits(
  p_user_id uuid,
  p_endpoint_bucket text,
  p_global_min_limit integer DEFAULT 20,
  p_global_day_limit integer DEFAULT 200,
  p_endpoint_limit integer DEFAULT 10,
  p_minute_window_seconds integer DEFAULT 60,
  p_day_window_seconds integer DEFAULT 86400
)
RETURNS TABLE (
  allowed boolean,
  blocked_bucket text,
  current_count integer,
  retry_after_seconds integer
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_now timestamptz := now();
  v_min_start timestamptz;
  v_day_start timestamptz;
  v_min_retry integer;
  v_day_retry integer;
  v_min_count integer;
  v_day_count integer;
  v_ep_count integer;
  v_blocked_bucket text := NULL;
  v_blocked_count integer := 0;
  v_max_retry integer := 0;
BEGIN
  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'User ID is required.'
      USING ERRCODE = '22023';
  END IF;

  IF p_endpoint_bucket IS NULL OR p_endpoint_bucket NOT IN ('gemini_assistant', 'gemini_extract') THEN
    RAISE EXCEPTION 'Invalid endpoint rate-limit bucket.'
      USING ERRCODE = '22023';
  END IF;

  IF p_global_min_limit IS NULL OR p_global_min_limit < 1 OR p_global_min_limit > 10000 THEN
    RAISE EXCEPTION 'Global minute limit must be between 1 and 10000.'
      USING ERRCODE = '22023';
  END IF;

  IF p_global_day_limit IS NULL OR p_global_day_limit < 1 OR p_global_day_limit > 100000 THEN
    RAISE EXCEPTION 'Global daily limit must be between 1 and 100000.'
      USING ERRCODE = '22023';
  END IF;

  IF p_endpoint_limit IS NULL OR p_endpoint_limit < 1 OR p_endpoint_limit > 10000 THEN
    RAISE EXCEPTION 'Endpoint limit must be between 1 and 10000.'
      USING ERRCODE = '22023';
  END IF;

  IF p_minute_window_seconds IS NULL OR p_minute_window_seconds < 10 OR p_minute_window_seconds > 3600 THEN
    RAISE EXCEPTION 'Minute window must be between 10 and 3600 seconds.'
      USING ERRCODE = '22023';
  END IF;

  IF p_day_window_seconds IS NULL OR p_day_window_seconds < 60 OR p_day_window_seconds > 604800 THEN
    RAISE EXCEPTION 'Day window must be between 60 and 604800 seconds.'
      USING ERRCODE = '22023';
  END IF;

  -- Serialize checks for this single user across concurrent Edge instances
  -- without blocking unrelated users or risking partial bucket charges.
  PERFORM pg_advisory_xact_lock(
    hashtextextended(p_user_id::text, 2026123011)
  );

  -- Opportunistic cleanup of expired windows for this user (no cron needed).
  DELETE FROM public.gemini_rate_limits grl
  WHERE grl.user_id = p_user_id
    AND grl.window_start < v_now - make_interval(secs => p_day_window_seconds);

  v_min_start := to_timestamp(
    floor(extract(epoch FROM v_now) / p_minute_window_seconds) * p_minute_window_seconds
  );
  v_day_start := to_timestamp(
    floor(extract(epoch FROM v_now) / p_day_window_seconds) * p_day_window_seconds
  );

  v_min_retry := GREATEST(
    1,
    ceil(
      extract(
        epoch FROM (v_min_start + make_interval(secs => p_minute_window_seconds) - v_now)
      )
    )::integer
  );
  v_day_retry := GREATEST(
    1,
    ceil(
      extract(
        epoch FROM (v_day_start + make_interval(secs => p_day_window_seconds) - v_now)
      )
    )::integer
  );

  SELECT COALESCE(grl.request_count, 0) INTO v_min_count
  FROM public.gemini_rate_limits grl
  WHERE grl.user_id = p_user_id
    AND grl.bucket = 'gemini_user_min'
    AND grl.window_start = v_min_start;
  v_min_count := COALESCE(v_min_count, 0);

  SELECT COALESCE(grl.request_count, 0) INTO v_day_count
  FROM public.gemini_rate_limits grl
  WHERE grl.user_id = p_user_id
    AND grl.bucket = 'gemini_user_day'
    AND grl.window_start = v_day_start;
  v_day_count := COALESCE(v_day_count, 0);

  SELECT COALESCE(grl.request_count, 0) INTO v_ep_count
  FROM public.gemini_rate_limits grl
  WHERE grl.user_id = p_user_id
    AND grl.bucket = p_endpoint_bucket
    AND grl.window_start = v_min_start;
  v_ep_count := COALESCE(v_ep_count, 0);

  -- Check all three buckets before incrementing ANY bucket so blocked requests
  -- never inflate counters or cause partial bucket charges.
  IF v_day_count >= p_global_day_limit THEN
    v_blocked_bucket := 'gemini_user_day';
    v_blocked_count := v_day_count;
    v_max_retry := v_day_retry;
  END IF;

  IF v_min_count >= p_global_min_limit AND v_min_retry >= v_max_retry THEN
    v_blocked_bucket := 'gemini_user_min';
    v_blocked_count := v_min_count;
    v_max_retry := v_min_retry;
  END IF;

  IF v_ep_count >= p_endpoint_limit AND v_min_retry >= v_max_retry THEN
    v_blocked_bucket := p_endpoint_bucket;
    v_blocked_count := v_ep_count;
    v_max_retry := v_min_retry;
  END IF;

  IF v_blocked_bucket IS NOT NULL THEN
    allowed := false;
    blocked_bucket := v_blocked_bucket;
    current_count := v_blocked_count;
    retry_after_seconds := v_max_retry;
    RETURN NEXT;
    RETURN;
  END IF;

  INSERT INTO public.gemini_rate_limits (user_id, bucket, window_start, request_count)
  VALUES
    (p_user_id, 'gemini_user_min', v_min_start, 1),
    (p_user_id, 'gemini_user_day', v_day_start, 1),
    (p_user_id, p_endpoint_bucket, v_min_start, 1)
  ON CONFLICT (user_id, bucket, window_start) DO UPDATE
    SET request_count = public.gemini_rate_limits.request_count + 1;

  allowed := true;
  blocked_bucket := NULL;
  current_count := v_ep_count + 1;
  retry_after_seconds := 0;
  RETURN NEXT;
END;
$$;

-- ============================================================================
-- 3. Restrict Rate-Limit RPC Strictly to `service_role`
-- ============================================================================

REVOKE ALL ON FUNCTION public.consume_gemini_rate_limits(uuid, text, integer, integer, integer, integer, integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consume_gemini_rate_limits(uuid, text, integer, integer, integer, integer, integer)
  TO service_role;
