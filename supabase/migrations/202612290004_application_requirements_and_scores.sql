-- SUBMITSAFE Phase 4 (Proposed Additive Migration — Local Only, Not Applied)
-- Adds:
--   1. `public.application_requirements` for user-owned proposed -> confirmed
--      requirements extracted from uploaded application guidelines.
--   2. Persisted readiness score and stale-invalidation columns on
--      `public.verification_runs` while preserving historical runs.
--
-- Keeps existing migrations 202612290001..202612290003 untouched.

-- ============================================================================
-- 1. User-Owned Application Requirements (Proposed -> Confirmed -> Rejected)
-- ============================================================================

CREATE TABLE public.application_requirements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id uuid NOT NULL,
  user_id uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  source_document_id uuid REFERENCES public.documents(id) ON DELETE SET NULL,
  code text NOT NULL CHECK (
    code ~ '^[a-z0-9]+(?:_[a-z0-9]+)*$'
    AND char_length(code) <= 100
  ),
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 200),
  description text NOT NULL DEFAULT '',
  required_document_type text NOT NULL CHECK (
    char_length(btrim(required_document_type)) BETWEEN 1 AND 100
  ),
  validation_rules jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (
    jsonb_typeof(validation_rules) = 'object'
  ),
  source_reference text,
  status text NOT NULL DEFAULT 'proposed' CHECK (
    status IN ('proposed', 'confirmed', 'rejected')
  ),
  confirmed_at timestamptz CHECK (
    (status = 'confirmed' AND confirmed_at IS NOT NULL)
    OR (status <> 'confirmed' AND confirmed_at IS NULL)
  ),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT fk_application_requirements_application_owner
    FOREIGN KEY (application_id, user_id)
    REFERENCES public.applications(id, user_id)
    ON DELETE CASCADE,
  CONSTRAINT uq_application_requirements_app_code UNIQUE (application_id, code)
);

CREATE INDEX idx_application_requirements_app_status
  ON public.application_requirements (application_id, status);

CREATE INDEX idx_application_requirements_user_id
  ON public.application_requirements (user_id);

CREATE INDEX idx_application_requirements_source_doc
  ON public.application_requirements (source_document_id)
  WHERE source_document_id IS NOT NULL;

CREATE TRIGGER trg_application_requirements_set_updated_at
  BEFORE UPDATE ON public.application_requirements
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- ============================================================================
-- 2. RLS & Least-Privilege Grants for `application_requirements`
-- ============================================================================

ALTER TABLE public.application_requirements ENABLE ROW LEVEL SECURITY;

-- Authenticated users may only SELECT their own rows via PostgREST.
-- All requirement extraction, confirmation, and rejection mutations occur
-- exclusively server-side through authenticated Edge Functions via `service_role`
-- (after RLS ownership verification), preventing clients from forging
-- `status = 'confirmed'` or arbitrary `validation_rules`.
REVOKE ALL ON public.application_requirements FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.application_requirements TO authenticated;

CREATE POLICY "application_requirements_select_own"
  ON public.application_requirements
  FOR SELECT
  TO authenticated
  USING (user_id = (SELECT auth.uid()));

-- ============================================================================
-- 3. Persisted Readiness Scores & Stale Tracking on `verification_runs`
-- ============================================================================

ALTER TABLE public.verification_runs
  ADD COLUMN readiness_score integer CHECK (
    readiness_score IS NULL OR (readiness_score >= 0 AND readiness_score <= 100)
  ),
  ADD COLUMN score_breakdown jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (
    jsonb_typeof(score_breakdown) = 'object'
  ),
  ADD COLUMN is_stale boolean NOT NULL DEFAULT false,
  ADD COLUMN invalidated_at timestamptz CHECK (
    invalidated_at IS NULL OR invalidated_at >= created_at
  );

CREATE INDEX idx_verification_runs_app_active
  ON public.verification_runs (application_id, is_stale, created_at DESC);
