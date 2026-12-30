-- SUBMITSAFE Milestone 4 (Proposed Additive Migration — Local Only, Not Applied)
-- Extends `public.requirement_templates` and `public.application_requirements`
-- with smart checklist metadata, non-empty supported `accepted_formats`,
-- optionality, official URL checks, and strict provenance invariants.
--
-- Keeps existing migrations 202612290001..202612300007 untouched.

-- ============================================================================
-- 1. Smart Checklist Columns on `public.requirement_templates`
-- ============================================================================

ALTER TABLE public.requirement_templates
  ADD COLUMN is_mandatory boolean NOT NULL DEFAULT true,
  ADD COLUMN accepted_formats text[] NOT NULL DEFAULT ARRAY[
    'application/pdf',
    'image/jpeg',
    'image/png',
    'image/webp'
  ]::text[],
  ADD COLUMN validity_guidance text,
  ADD COLUMN official_source_url text,
  ADD COLUMN obtain_instructions text NOT NULL DEFAULT '',
  ADD COLUMN provenance_status text NOT NULL DEFAULT 'starter_unverified';

UPDATE public.requirement_templates
SET provenance_status = CASE
  WHEN source_verified_at IS NOT NULL
    AND official_source_url IS NOT NULL
    THEN 'verified_official'
  ELSE 'starter_unverified'
END;

ALTER TABLE public.requirement_templates
  ADD CONSTRAINT chk_requirement_templates_accepted_formats CHECK (
    cardinality(accepted_formats) > 0
    AND array_position(accepted_formats, NULL) IS NULL
    AND accepted_formats <@ ARRAY[
      'application/pdf',
      'image/jpeg',
      'image/png',
      'image/webp'
    ]::text[]
  ),
  ADD CONSTRAINT chk_requirement_templates_official_url CHECK (
    official_source_url IS NULL
    OR official_source_url ~ '^https://[^\s]+$'
  ),
  ADD CONSTRAINT chk_requirement_templates_provenance CHECK (
    provenance_status IN ('verified_official', 'starter_unverified')
  ),
  ADD CONSTRAINT chk_requirement_templates_verified_invariant CHECK (
    provenance_status <> 'verified_official'
    OR (official_source_url IS NOT NULL AND source_verified_at IS NOT NULL)
  );

-- Enrich existing unverified starter rows safely without modifying verified templates.
UPDATE public.requirement_templates
SET
  is_mandatory = true,
  accepted_formats = ARRAY['application/pdf', 'image/jpeg', 'image/png', 'image/webp']::text[],
  validity_guidance = 'Check target institution validity window; passport should typically remain valid past program enrollment.',
  obtain_instructions = 'Scan or photograph the clear bio-data page of your current government-issued passport.'
WHERE code = 'identity_passport'
  AND provenance_status = 'starter_unverified'
  AND obtain_instructions = '';

UPDATE public.requirement_templates
SET
  is_mandatory = true,
  accepted_formats = ARRAY['application/pdf', 'image/jpeg', 'image/png', 'image/webp']::text[],
  validity_guidance = NULL,
  obtain_instructions = 'Request an official transcript PDF or sealed copy from your registrar/university portal and ensure all pages are legible.'
WHERE code = 'academic_transcript'
  AND provenance_status = 'starter_unverified'
  AND obtain_instructions = '';

-- ============================================================================
-- 2. Smart Checklist Columns & Provenance Invariants on `public.application_requirements`
-- ============================================================================

ALTER TABLE public.application_requirements
  ADD COLUMN is_mandatory boolean NOT NULL DEFAULT true,
  ADD COLUMN accepted_formats text[] NOT NULL DEFAULT ARRAY[
    'application/pdf',
    'image/jpeg',
    'image/png',
    'image/webp'
  ]::text[],
  ADD COLUMN validity_guidance text,
  ADD COLUMN official_source_url text,
  ADD COLUMN obtain_instructions text NOT NULL DEFAULT '',
  ADD COLUMN provenance_status text NOT NULL DEFAULT 'ai_proposed';

-- Preserve existing status/provenance invariants on any pre-existing rows.
UPDATE public.application_requirements
SET provenance_status = CASE
  WHEN status = 'confirmed' THEN 'user_confirmed'
  WHEN status = 'rejected' THEN 'rejected'
  ELSE 'ai_proposed'
END;

ALTER TABLE public.application_requirements
  ADD CONSTRAINT chk_application_requirements_accepted_formats CHECK (
    cardinality(accepted_formats) > 0
    AND array_position(accepted_formats, NULL) IS NULL
    AND accepted_formats <@ ARRAY[
      'application/pdf',
      'image/jpeg',
      'image/png',
      'image/webp'
    ]::text[]
  ),
  ADD CONSTRAINT chk_application_requirements_official_url CHECK (
    official_source_url IS NULL
    OR official_source_url ~ '^https://[^\s]+$'
  ),
  ADD CONSTRAINT chk_application_requirements_provenance CHECK (
    provenance_status IN (
      'ai_proposed',
      'user_confirmed',
      'verified_official',
      'rejected'
    )
  ),
  ADD CONSTRAINT chk_application_requirements_status_provenance CHECK (
    (status = 'proposed' AND provenance_status = 'ai_proposed')
    OR (status = 'rejected' AND provenance_status = 'rejected')
    OR (
      status = 'confirmed'
      AND provenance_status IN ('user_confirmed', 'verified_official')
    )
  ),
  ADD CONSTRAINT chk_application_requirements_verified_invariant CHECK (
    provenance_status <> 'verified_official'
    OR official_source_url IS NOT NULL
  );
