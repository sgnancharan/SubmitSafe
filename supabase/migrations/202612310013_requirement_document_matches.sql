-- SUBMITSAFE Phase 6: Requirement-to-Document Match & Lifecycle Tracking
-- Local additive migration ONLY — DO NOT apply to production without explicit approval.
--
-- Keeps existing migrations 202612290001..202612310012 completely untouched.
--
-- Why this migration is needed:
--   Previously, requirement satisfaction was inferred only by exact string equality
--   on `documents.document_type = requirement.required_document_type`, with no
--   persistent record of:
--     1. Explicit match statuses (`MATCHED`, `POSSIBLE_MATCH`, `NOT_MATCHED`,
--        `NEEDS_USER_CONFIRMATION`, `NEEDS_REVIEW`).
--     2. One document legitimately satisfying multiple compatible requirements.
--     3. Subtype/exam/issuer match signals and discrepancy explanations.
--     4. Honest 6-stage lifecycle state (`uploaded` -> `classified` -> `extracted`
--        -> `matched` -> `checked` -> `verified`).
--     5. Explicit user confirmation for uncertain classifications or matches.
--
-- Security model:
--   - RLS enabled; authenticated users may ONLY SELECT their own rows.
--   - All INSERT / UPDATE / DELETE mutations run exclusively server-side through
--     authenticated Edge Functions via `service_role` after JWT + RLS ownership checks.
--   - Composite FKs prevent linking a document or requirement across different users.

CREATE TABLE IF NOT EXISTS public.requirement_document_matches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  application_id uuid NOT NULL,
  document_id uuid NOT NULL,
  application_requirement_id uuid NOT NULL REFERENCES public.application_requirements(id) ON DELETE CASCADE,
  match_status text NOT NULL CHECK (
    match_status IN (
      'MATCHED',
      'POSSIBLE_MATCH',
      'NOT_MATCHED',
      'NEEDS_USER_CONFIRMATION',
      'NEEDS_REVIEW'
    )
  ),
  match_confidence numeric(4, 3) NOT NULL DEFAULT 0.000 CHECK (
    match_confidence >= 0 AND match_confidence <= 1
  ),
  match_reason text NOT NULL DEFAULT '',
  matched_signals jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (
    jsonb_typeof(matched_signals) = 'array'
  ),
  discrepancies jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (
    jsonb_typeof(discrepancies) = 'array'
  ),
  lifecycle_stage text NOT NULL DEFAULT 'uploaded' CHECK (
    lifecycle_stage IN (
      'uploaded',
      'classified',
      'extracted',
      'matched',
      'checked',
      'verified'
    )
  ),
  is_user_confirmed boolean NOT NULL DEFAULT false,
  confirmed_at timestamptz CHECK (
    (is_user_confirmed = true AND confirmed_at IS NOT NULL)
    OR (is_user_confirmed = false AND confirmed_at IS NULL)
  ),
  checked_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT fk_rdm_application_owner
    FOREIGN KEY (application_id, user_id)
    REFERENCES public.applications(id, user_id)
    ON DELETE CASCADE,
  CONSTRAINT fk_rdm_document_owner
    FOREIGN KEY (document_id, user_id)
    REFERENCES public.documents(id, user_id)
    ON DELETE CASCADE,
  CONSTRAINT uq_rdm_document_requirement UNIQUE (document_id, application_requirement_id)
);

CREATE INDEX IF NOT EXISTS idx_rdm_application_status
  ON public.requirement_document_matches (application_id, match_status);

CREATE INDEX IF NOT EXISTS idx_rdm_requirement_id
  ON public.requirement_document_matches (application_requirement_id);

CREATE INDEX IF NOT EXISTS idx_rdm_document_id
  ON public.requirement_document_matches (document_id);

CREATE TRIGGER trg_rdm_set_updated_at
  BEFORE UPDATE ON public.requirement_document_matches
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.requirement_document_matches ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.requirement_document_matches FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.requirement_document_matches TO authenticated;

CREATE POLICY "rdm_select_own"
  ON public.requirement_document_matches
  FOR SELECT
  TO authenticated
  USING (user_id = (SELECT auth.uid()));
