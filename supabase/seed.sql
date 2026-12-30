-- SUBMITSAFE MVP Starter Catalog Seed (Idempotent, Local/Staging Reference)
-- Provides baseline application types and minimal starter checklists without
-- fabricating official agency or institutional rules or official URLs.

INSERT INTO public.application_types (
  slug,
  name,
  description,
  is_active
)
VALUES
  (
    'university-admission',
    'University & Graduate Admission',
    'Baseline checklist for identity and academic records. Confirm or extract institution-specific rules before submission.',
    true
  ),
  (
    'scholarship-application',
    'Scholarship & Fellowship Application',
    'Starter readiness workspace for scholarship packets. Add or confirm official program rules from your sponsor guidelines.',
    true
  ),
  (
    'custom-guideline-check',
    'Custom Guideline Readiness Check',
    'Starts without pre-baked templates so you can paste or upload official guidelines and confirm every requirement explicitly.',
    true
  )
ON CONFLICT (slug) DO NOTHING;

INSERT INTO public.requirement_templates (
  application_type_id,
  code,
  title,
  description,
  required_document_type,
  validation_rules,
  source_reference,
  source_verified_at,
  is_active,
  is_mandatory,
  accepted_formats,
  validity_guidance,
  official_source_url,
  obtain_instructions,
  provenance_status
)
SELECT
  atype.id,
  v.code,
  v.title,
  v.description,
  v.required_document_type,
  v.validation_rules,
  v.source_reference,
  NULL,
  true,
  v.is_mandatory,
  v.accepted_formats,
  v.validity_guidance,
  NULL,
  v.obtain_instructions,
  'starter_unverified'
FROM public.application_types atype
JOIN (
  VALUES
    (
      'university-admission',
      'identity_passport',
      'Valid Government Passport',
      'Required to verify applicant legal identity across admission forms and academic credentials.',
      'passport',
      '{"mustBeUnexpired": true, "requireNameMatch": true}'::jsonb,
      'Starter MVP checklist — verify exact ID requirements against your target university guidelines.',
      true,
      ARRAY['application/pdf', 'image/jpeg', 'image/png', 'image/webp']::text[],
      'Check target institution validity window; passport should typically remain valid past program enrollment.',
      'Scan or photograph the clear bio-data page of your current government-issued passport.'
    ),
    (
      'university-admission',
      'academic_transcript',
      'Official Academic Transcript',
      'Required to verify coursework, grades, and degree progression matching the applicant identity.',
      'academic_transcript',
      '{"mustBeUnexpired": false, "requireNameMatch": true}'::jsonb,
      'Starter MVP checklist — verify sealing, translation, and recency rules with your target university.',
      true,
      ARRAY['application/pdf', 'image/jpeg', 'image/png', 'image/webp']::text[],
      NULL,
      'Request an official transcript PDF or sealed copy from your registrar/university portal and ensure all pages are legible.'
    ),
    (
      'scholarship-application',
      'identity_passport',
      'Applicant Passport',
      'Required to confirm applicant identity and nationality eligibility against sponsor records.',
      'passport',
      '{"mustBeUnexpired": true, "requireNameMatch": true}'::jsonb,
      'Starter MVP checklist — confirm accepted identity documents with your scholarship sponsor.',
      true,
      ARRAY['application/pdf', 'image/jpeg', 'image/png', 'image/webp']::text[],
      'Check sponsor validity rules; passport should typically remain valid throughout the award review period.',
      'Scan or photograph the clear bio-data page of your current government-issued passport.'
    ),
    (
      'scholarship-application',
      'academic_transcript',
      'Academic Transcript',
      'Required to confirm academic standing and enrollment history for scholarship review.',
      'academic_transcript',
      '{"mustBeUnexpired": false, "requireNameMatch": true}'::jsonb,
      'Starter MVP checklist — confirm official transcript rules with your scholarship sponsor.',
      true,
      ARRAY['application/pdf', 'image/jpeg', 'image/png', 'image/webp']::text[],
      NULL,
      'Obtain an official academic transcript PDF or registrar-issued copy showing all completed terms.'
    )
) AS v(
  type_slug,
  code,
  title,
  description,
  required_document_type,
  validation_rules,
  source_reference,
  is_mandatory,
  accepted_formats,
  validity_guidance,
  obtain_instructions
)
  ON atype.slug = v.type_slug
ON CONFLICT (application_type_id, code) DO NOTHING;

-- Modular application category registry (no fabricated official rules or URLs).
INSERT INTO public.application_types (
  slug,
  name,
  description,
  is_active
)
VALUES
  (
    'government-scheme',
    'Government Schemes',
    'Central and state welfare, subsidy, housing, or financial-aid scheme applications.',
    true
  ),
  (
    'government-certificate',
    'Government Certificates',
    'Income, caste, domicile, residency, birth, or official clearance certificates.',
    true
  ),
  (
    'job-internship',
    'Jobs & Internships',
    'Public-sector recruitments, private roles, graduate programs, and internships.',
    true
  ),
  (
    'grant-fellowship',
    'Grants & Fellowships',
    'Research grants, innovation grants, and national or international fellowships.',
    true
  ),
  (
    'hackathon-competition',
    'Hackathons & Competitions',
    'Student hackathons, innovation challenges, and academic competitions.',
    true
  ),
  (
    'tender-business',
    'Tenders & Business Applications',
    'Vendor registrations, business licenses, MSME filings, and procurement tenders.',
    true
  ),
  (
    'visa-study-abroad',
    'Visa & Study Abroad',
    'Student visas, work permits, exchange programs, and consular filings.',
    true
  ),
  (
    'other-application',
    'Other Applications',
    'Any other legitimate official application process researched from primary sources.',
    true
  )
ON CONFLICT (slug) DO NOTHING;
