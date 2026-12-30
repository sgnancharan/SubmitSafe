-- SUBMITSAFE Phase 5: AI Application Research, Intake & Document Acquisition Schema
-- Local additive migration ONLY — DO NOT apply to production without explicit approval.
--
-- Keeps existing migrations 202612290001..202612300011 completely untouched.
-- Reuses existing `public.applications`, `public.application_types`,
-- `public.application_requirements`, `public.documents`, and `public.set_updated_at()`.
--
-- Security model:
--   - Strict RLS on every new table scoped to `user_id = (SELECT auth.uid())`.
--   - Research jobs, sources, and AI-verified requirements are SELECT-only for
--     authenticated clients; all mutations occur exclusively via authenticated
--     Edge Functions using `service_role` after JWT + ownership verification.
--   - Conversations allow authenticated SELECT of own rows; writes go through
--     authenticated Edge Functions so server-extracted intake state cannot be forged.
--   - Document acquisition user tracking status is updated via authenticated Edge
--     Function RPC/handler and NEVER alters AI verification status.

-- ============================================================================
-- 1. Application Intake & Contextual Conversations
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.application_conversations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  application_id uuid,
  title text NOT NULL DEFAULT 'New Application Intake' CHECK (
    char_length(btrim(title)) BETWEEN 1 AND 200
  ),
  category_slug text NOT NULL DEFAULT 'other-application' CHECK (
    category_slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$' AND char_length(category_slug) <= 100
  ),
  intake_context jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (
    jsonb_typeof(intake_context) = 'object'
  ),
  messages jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (
    jsonb_typeof(messages) = 'array'
  ),
  missing_fields jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (
    jsonb_typeof(missing_fields) = 'array'
  ),
  ready_for_research boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'active' CHECK (
    status IN ('active', 'researching', 'completed', 'archived')
  ),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT fk_app_conversations_application_owner
    FOREIGN KEY (application_id, user_id)
    REFERENCES public.applications(id, user_id)
    ON DELETE SET NULL (application_id),
  CONSTRAINT uq_app_conversations_id_user UNIQUE (id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_app_conversations_user_updated
  ON public.application_conversations (user_id, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_app_conversations_application
  ON public.application_conversations (application_id)
  WHERE application_id IS NOT NULL;

CREATE TRIGGER trg_app_conversations_set_updated_at
  BEFORE UPDATE ON public.application_conversations
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.application_conversations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.application_conversations FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.application_conversations TO authenticated;

CREATE POLICY "app_conversations_select_own"
  ON public.application_conversations
  FOR SELECT
  TO authenticated
  USING (user_id = (SELECT auth.uid()));

-- ============================================================================
-- 2. Research Jobs (Versioned, Resumable, Idempotent Pipeline)
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.research_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  application_id uuid,
  conversation_id uuid,
  research_version integer NOT NULL DEFAULT 1 CHECK (research_version >= 1),
  idempotency_key text NOT NULL CHECK (char_length(btrim(idempotency_key)) BETWEEN 8 AND 160),
  category_slug text NOT NULL DEFAULT 'other-application' CHECK (
    category_slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$' AND char_length(category_slug) <= 100
  ),
  intake_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (
    jsonb_typeof(intake_snapshot) = 'object'
  ),
  queries_executed jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (
    jsonb_typeof(queries_executed) = 'array'
  ),
  status text NOT NULL DEFAULT 'queued' CHECK (
    status IN (
      'queued',
      'searching',
      'extracting',
      'analyzing',
      'verifying',
      'generating_document_guides',
      'completed',
      'partially_completed',
      'failed',
      'cancelled'
    )
  ),
  progress_summary text NOT NULL DEFAULT '',
  application_summary jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (
    jsonb_typeof(application_summary) = 'object'
  ),
  api_usage jsonb NOT NULL DEFAULT '{"serpCalls":0,"scraperCalls":0,"geminiCalls":0,"cacheHits":0,"failures":0}'::jsonb CHECK (
    jsonb_typeof(api_usage) = 'object'
  ),
  error_code text,
  error_message text,
  started_at timestamptz,
  completed_at timestamptz,
  expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT fk_research_jobs_application_owner
    FOREIGN KEY (application_id, user_id)
    REFERENCES public.applications(id, user_id)
    ON DELETE SET NULL (application_id),
  CONSTRAINT fk_research_jobs_conversation_owner
    FOREIGN KEY (conversation_id, user_id)
    REFERENCES public.application_conversations(id, user_id)
    ON DELETE SET NULL (conversation_id),
  CONSTRAINT uq_research_jobs_user_idempotency UNIQUE (user_id, idempotency_key),
  CONSTRAINT uq_research_jobs_id_user UNIQUE (id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_research_jobs_user_created
  ON public.research_jobs (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_research_jobs_conversation
  ON public.research_jobs (conversation_id, created_at DESC)
  WHERE conversation_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_research_jobs_application
  ON public.research_jobs (application_id, created_at DESC)
  WHERE application_id IS NOT NULL;

CREATE TRIGGER trg_research_jobs_set_updated_at
  BEFORE UPDATE ON public.research_jobs
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.research_jobs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.research_jobs FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.research_jobs TO authenticated;

CREATE POLICY "research_jobs_select_own"
  ON public.research_jobs
  FOR SELECT
  TO authenticated
  USING (user_id = (SELECT auth.uid()));

-- ============================================================================
-- 3. Research Sources (Discovered via SerpApi, Extracted via ScraperAPI)
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.research_sources (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  research_job_id uuid NOT NULL,
  user_id uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  url text NOT NULL CHECK (url ~ '^https?://[^\s]+$' AND char_length(url) <= 2048),
  canonical_url text NOT NULL CHECK (canonical_url ~ '^https?://[^\s]+$' AND char_length(canonical_url) <= 2048),
  domain text NOT NULL CHECK (char_length(btrim(domain)) BETWEEN 1 AND 255),
  title text NOT NULL DEFAULT '',
  snippet text NOT NULL DEFAULT '',
  source_kind text NOT NULL DEFAULT 'supplementary' CHECK (
    source_kind IN (
      'official_government',
      'official_institution',
      'official_portal',
      'issuing_authority',
      'recognized_organization',
      'supplementary'
    )
  ),
  authority_tier smallint NOT NULL DEFAULT 6 CHECK (authority_tier BETWEEN 1 AND 6),
  search_query text NOT NULL DEFAULT '',
  scrape_status text NOT NULL DEFAULT 'pending' CHECK (
    scrape_status IN (
      'pending',
      'scraped',
      'cached',
      'blocked',
      'rate_limited',
      'timeout',
      'failed',
      'skipped_duplicate'
    )
  ),
  http_status integer,
  content_hash text,
  extracted_headings jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (
    jsonb_typeof(extracted_headings) = 'array'
  ),
  extracted_excerpt text NOT NULL DEFAULT '',
  extracted_links jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (
    jsonb_typeof(extracted_links) = 'array'
  ),
  last_updated_text text,
  error_reason text,
  scraped_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT fk_research_sources_job_owner
    FOREIGN KEY (research_job_id, user_id)
    REFERENCES public.research_jobs(id, user_id)
    ON DELETE CASCADE,
  CONSTRAINT uq_research_sources_job_canonical UNIQUE (research_job_id, canonical_url),
  CONSTRAINT uq_research_sources_id_user UNIQUE (id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_research_sources_job_tier
  ON public.research_sources (research_job_id, authority_tier ASC, created_at ASC);

CREATE INDEX IF NOT EXISTS idx_research_sources_canonical_scraped
  ON public.research_sources (user_id, canonical_url, scraped_at DESC)
  WHERE scrape_status = 'scraped';

ALTER TABLE public.research_sources ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.research_sources FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.research_sources TO authenticated;

CREATE POLICY "research_sources_select_own"
  ON public.research_sources
  FOR SELECT
  TO authenticated
  USING (user_id = (SELECT auth.uid()));

-- ============================================================================
-- 4. Verified Requirements & Structured Document Acquisition Guides
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.research_requirements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  research_job_id uuid NOT NULL,
  user_id uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  linked_application_requirement_id uuid REFERENCES public.application_requirements(id) ON DELETE SET NULL,
  code text NOT NULL CHECK (
    code ~ '^[a-z0-9]+(?:_[a-z0-9]+)*$' AND char_length(code) <= 100
  ),
  claim_title text NOT NULL CHECK (char_length(btrim(claim_title)) BETWEEN 1 AND 220),
  document_name text,
  description text NOT NULL DEFAULT '',
  why_required text NOT NULL DEFAULT '',
  requirement_scope text NOT NULL DEFAULT 'required_for_all' CHECK (
    requirement_scope IN (
      'required_for_all',
      'conditional',
      'optional',
      'not_applicable'
    )
  ),
  condition_explanation text,
  required_document_type text NOT NULL DEFAULT 'other' CHECK (
    char_length(btrim(required_document_type)) BETWEEN 1 AND 100
  ),
  accepted_formats text[] NOT NULL DEFAULT ARRAY[
    'application/pdf',
    'image/jpeg',
    'image/png'
  ]::text[] CHECK (
    cardinality(accepted_formats) > 0
    AND array_position(accepted_formats, NULL) IS NULL
    AND accepted_formats <@ ARRAY[
      'application/pdf',
      'image/jpeg',
      'image/png',
      'image/webp'
    ]::text[]
  ),
  validity_guidance text,
  issuing_authority text,
  verification_status text NOT NULL DEFAULT 'unverified' CHECK (
    verification_status IN (
      'verified',
      'partially_verified',
      'conflicting',
      'unverified',
      'outdated',
      'needs_human_review'
    )
  ),
  verification_reason text NOT NULL DEFAULT '',
  conflict_notes text,
  official_source_url text CHECK (
    official_source_url IS NULL OR official_source_url ~ '^https?://[^\s]+$'
  ),
  supporting_evidence jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (
    jsonb_typeof(supporting_evidence) = 'array'
  ),
  cross_check_count integer NOT NULL DEFAULT 0 CHECK (cross_check_count >= 0),
  acquisition_guide jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (
    jsonb_typeof(acquisition_guide) = 'object'
  ),
  -- User-tracked progress is strictly separate from AI/document verification.
  user_tracking_status text NOT NULL DEFAULT 'missing' CHECK (
    user_tracking_status IN (
      'missing',
      'already_available',
      'obtaining',
      'uploaded',
      'saved_for_later'
    )
  ),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT fk_research_requirements_job_owner
    FOREIGN KEY (research_job_id, user_id)
    REFERENCES public.research_jobs(id, user_id)
    ON DELETE CASCADE,
  CONSTRAINT uq_research_requirements_job_code UNIQUE (research_job_id, code),
  CONSTRAINT chk_research_requirements_verified_has_source CHECK (
    verification_status <> 'verified'
    OR (official_source_url IS NOT NULL AND jsonb_array_length(supporting_evidence) > 0)
  )
);

CREATE INDEX IF NOT EXISTS idx_research_requirements_job_scope
  ON public.research_requirements (research_job_id, requirement_scope, verification_status);

CREATE INDEX IF NOT EXISTS idx_research_requirements_user
  ON public.research_requirements (user_id, updated_at DESC);

CREATE TRIGGER trg_research_requirements_set_updated_at
  BEFORE UPDATE ON public.research_requirements
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.research_requirements ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.research_requirements FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.research_requirements TO authenticated;

CREATE POLICY "research_requirements_select_own"
  ON public.research_requirements
  FOR SELECT
  TO authenticated
  USING (user_id = (SELECT auth.uid()));
