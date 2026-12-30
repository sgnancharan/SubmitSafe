-- SUBMITSAFE Phase 2: Initial Database Schema
-- Creates core tables, foreign keys, integrity constraints, triggers, and indexes.
-- Note: RLS policies are defined in 202612290002_rls_policies.sql.

-- ============================================================================
-- 1. Shared Trigger Helpers
-- ============================================================================

CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.set_updated_at() FROM PUBLIC, anon, authenticated;

-- ============================================================================
-- 2. Tables
-- ============================================================================

-- User profile linked 1:1 to Supabase Auth users.
CREATE TABLE public.profiles (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  full_name text CHECK (full_name IS NULL OR char_length(btrim(full_name)) <= 200),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- System-managed catalog of supported application types (e.g. visa, grant, onboarding).
CREATE TABLE public.application_types (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$' AND char_length(slug) <= 100),
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 150),
  description text NOT NULL DEFAULT '',
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- System-managed checklist / validation rules per application type.
CREATE TABLE public.requirement_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_type_id uuid NOT NULL REFERENCES public.application_types(id) ON DELETE CASCADE,
  code text NOT NULL CHECK (code ~ '^[a-z0-9]+(?:_[a-z0-9]+)*$' AND char_length(code) <= 100),
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 200),
  description text NOT NULL DEFAULT '',
  required_document_type text NOT NULL CHECK (char_length(btrim(required_document_type)) BETWEEN 1 AND 100),
  validation_rules jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(validation_rules) = 'object'),
  source_reference text,
  source_verified_at timestamptz,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_requirement_templates_type_code UNIQUE (application_type_id, code)
);

-- User-owned application workspaces.
CREATE TABLE public.applications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  application_type_id uuid NOT NULL REFERENCES public.application_types(id) ON DELETE RESTRICT,
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 200),
  status text NOT NULL DEFAULT 'draft' CHECK (
    status IN (
      'draft',
      'collecting_documents',
      'verifying',
      'ready',
      'needs_attention',
      'archived'
    )
  ),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  -- Composite key prevents child records from linking to another user's application.
  CONSTRAINT uq_applications_id_user UNIQUE (id, user_id)
);

-- User-uploaded documents stored in private Supabase Storage.
CREATE TABLE public.documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id uuid NOT NULL,
  user_id uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  original_filename text NOT NULL CHECK (char_length(btrim(original_filename)) BETWEEN 1 AND 255),
  storage_path text NOT NULL UNIQUE CHECK (
    position('..' IN storage_path) = 0
    AND storage_path LIKE (user_id::text || '/' || application_id::text || '/%')
    AND array_length(string_to_array(storage_path, '/'), 1) = 3
    AND length(btrim(split_part(storage_path, '/', 3))) > 0
  ),
  mime_type text NOT NULL CHECK (
    mime_type IN (
      'application/pdf',
      'image/jpeg',
      'image/png',
      'image/webp'
    )
  ),
  file_size bigint NOT NULL CHECK (file_size > 0 AND file_size <= 52428800),
  document_type text NOT NULL DEFAULT 'unknown' CHECK (char_length(btrim(document_type)) BETWEEN 1 AND 100),
  processing_status text NOT NULL DEFAULT 'uploaded' CHECK (
    processing_status IN (
      'pending_upload',
      'uploaded',
      'processing',
      'extracted',
      'failed'
    )
  ),
  uploaded_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT fk_documents_application_owner
    FOREIGN KEY (application_id, user_id)
    REFERENCES public.applications(id, user_id)
    ON DELETE CASCADE,
  CONSTRAINT uq_documents_id_user UNIQUE (id, user_id)
);

-- Structured AI extraction outputs derived from a document.
CREATE TABLE public.extraction_results (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id uuid NOT NULL REFERENCES public.documents(id) ON DELETE CASCADE,
  extracted_data jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(extracted_data) = 'object'),
  extraction_model text NOT NULL CHECK (char_length(btrim(extraction_model)) BETWEEN 1 AND 100),
  extraction_status text NOT NULL DEFAULT 'pending' CHECK (
    extraction_status IN (
      'pending',
      'processing',
      'succeeded',
      'failed'
    )
  ),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Readiness verification execution runs per application.
CREATE TABLE public.verification_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id uuid NOT NULL,
  user_id uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'queued' CHECK (
    status IN (
      'queued',
      'running',
      'completed',
      'failed'
    )
  ),
  overall_readiness text NOT NULL DEFAULT 'pending' CHECK (
    overall_readiness IN (
      'pending',
      'ready',
      'needs_attention',
      'incomplete',
      'not_ready'
    )
  ),
  summary text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz CHECK (completed_at IS NULL OR completed_at >= created_at),
  CONSTRAINT fk_verification_runs_application_owner
    FOREIGN KEY (application_id, user_id)
    REFERENCES public.applications(id, user_id)
    ON DELETE CASCADE
);

-- Actionable findings generated during a verification run.
CREATE TABLE public.verification_findings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  verification_run_id uuid NOT NULL REFERENCES public.verification_runs(id) ON DELETE CASCADE,
  document_id uuid REFERENCES public.documents(id) ON DELETE CASCADE,
  requirement_template_id uuid REFERENCES public.requirement_templates(id) ON DELETE SET NULL,
  finding_type text NOT NULL CHECK (
    finding_type IN (
      'missing_document',
      'expired_document',
      'name_mismatch',
      'date_inconsistency',
      'unreadable_document',
      'incomplete_information',
      'requirement_not_met',
      'other'
    )
  ),
  severity text NOT NULL CHECK (
    severity IN (
      'info',
      'warning',
      'error',
      'critical'
    )
  ),
  description text NOT NULL CHECK (char_length(btrim(description)) > 0),
  evidence jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(evidence) = 'object'),
  suggested_action text NOT NULL DEFAULT '',
  user_review_status text NOT NULL DEFAULT 'pending' CHECK (
    user_review_status IN (
      'pending',
      'acknowledged',
      'resolved',
      'dismissed'
    )
  ),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ============================================================================
-- 3. Indexes
-- ============================================================================

CREATE INDEX idx_requirement_templates_app_type_active
  ON public.requirement_templates (application_type_id, is_active);

CREATE INDEX idx_applications_user_created
  ON public.applications (user_id, created_at DESC);

CREATE INDEX idx_applications_type_id
  ON public.applications (application_type_id);

CREATE INDEX idx_documents_application_uploaded
  ON public.documents (application_id, uploaded_at DESC);

CREATE INDEX idx_documents_user_id
  ON public.documents (user_id);

CREATE INDEX idx_extraction_results_document_created
  ON public.extraction_results (document_id, created_at DESC);

CREATE INDEX idx_verification_runs_application_created
  ON public.verification_runs (application_id, created_at DESC);

CREATE INDEX idx_verification_runs_user_id
  ON public.verification_runs (user_id);

CREATE INDEX idx_verification_findings_run_severity
  ON public.verification_findings (verification_run_id, severity);

CREATE INDEX idx_verification_findings_document_id
  ON public.verification_findings (document_id)
  WHERE document_id IS NOT NULL;

CREATE INDEX idx_verification_findings_template_id
  ON public.verification_findings (requirement_template_id)
  WHERE requirement_template_id IS NOT NULL;

-- ============================================================================
-- 4. Updated-at Triggers & Safe Profile Auto-Creation
-- ============================================================================

CREATE TRIGGER trg_profiles_set_updated_at
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER trg_applications_set_updated_at
  BEFORE UPDATE ON public.applications
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_full_name text;
BEGIN
  v_full_name := NULLIF(btrim(COALESCE(NEW.raw_user_meta_data ->> 'full_name', '')), '');
  IF v_full_name IS NOT NULL THEN
    v_full_name := left(v_full_name, 200);
  END IF;

  INSERT INTO public.profiles (id, full_name)
  VALUES (NEW.id, v_full_name)
  ON CONFLICT (id) DO NOTHING;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_new_user();

-- Backfill profiles safely if any auth.users exist prior to migration.
INSERT INTO public.profiles (id, full_name)
SELECT
  u.id,
  left(NULLIF(btrim(COALESCE(u.raw_user_meta_data ->> 'full_name', '')), ''), 200)
FROM auth.users u
ON CONFLICT (id) DO NOTHING;
