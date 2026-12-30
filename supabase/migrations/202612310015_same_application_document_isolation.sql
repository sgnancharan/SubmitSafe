-- SUBMITSAFE Phase 8: Enforce Same-Application Document & Requirement Isolation
-- Local additive migration ONLY — DO NOT apply to production without explicit approval.
--
-- Keeps existing migrations 202612290001..202612310014 completely untouched.
--
-- Why this migration is needed:
--   `public.requirement_document_matches` previously enforced same-`user_id`
--   ownership, but did NOT enforce at the database constraint level that
--   `document_id`, `application_requirement_id`, and `application_id` all
--   belong to the EXACT same application.
--
-- Safety:
--   - Performs a read-only preflight check first and ABORTS immediately if any
--     existing row violates same-application or same-user consistency.
--   - Never deletes, moves, or silently rewrites existing records.
--   - Preserves all document replacement history columns, indexes, RLS policies,
--     and BH-01 column-level grants.

DO $$
DECLARE
  v_doc_mismatches bigint;
  v_req_mismatches bigint;
BEGIN
  SELECT count(*) INTO v_doc_mismatches
  FROM public.requirement_document_matches m
  LEFT JOIN public.documents d
    ON d.id = m.document_id
   AND d.application_id = m.application_id
   AND d.user_id = m.user_id
  WHERE d.id IS NULL;

  IF v_doc_mismatches > 0 THEN
    RAISE EXCEPTION
      'Cannot enforce same-application FK on requirement_document_matches: % row(s) reference a document from a different application or user. Inspect and resolve manually before applying migration 202612310015.',
      v_doc_mismatches;
  END IF;

  SELECT count(*) INTO v_req_mismatches
  FROM public.requirement_document_matches m
  LEFT JOIN public.application_requirements r
    ON r.id = m.application_requirement_id
   AND r.application_id = m.application_id
   AND r.user_id = m.user_id
  WHERE r.id IS NULL;

  IF v_req_mismatches > 0 THEN
    RAISE EXCEPTION
      'Cannot enforce same-application FK on requirement_document_matches: % row(s) reference a requirement from a different application or user. Inspect and resolve manually before applying migration 202612310015.',
      v_req_mismatches;
  END IF;
END $$;

-- 1. Add composite uniqueness targets (id, application_id, user_id)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_constraint
    WHERE conrelid = 'public.documents'::regclass
      AND conname = 'uq_documents_id_app_user'
  ) THEN
    ALTER TABLE public.documents
      ADD CONSTRAINT uq_documents_id_app_user
      UNIQUE (id, application_id, user_id);
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_constraint
    WHERE conrelid = 'public.application_requirements'::regclass
      AND conname = 'uq_application_requirements_id_app_user'
  ) THEN
    ALTER TABLE public.application_requirements
      ADD CONSTRAINT uq_application_requirements_id_app_user
      UNIQUE (id, application_id, user_id);
  END IF;
END $$;

-- 2. Add strict same-application composite foreign keys on requirement_document_matches
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_constraint
    WHERE conrelid = 'public.requirement_document_matches'::regclass
      AND conname = 'fk_rdm_document_app_owner'
  ) THEN
    ALTER TABLE public.requirement_document_matches
      ADD CONSTRAINT fk_rdm_document_app_owner
      FOREIGN KEY (document_id, application_id, user_id)
      REFERENCES public.documents(id, application_id, user_id)
      ON DELETE CASCADE;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_constraint
    WHERE conrelid = 'public.requirement_document_matches'::regclass
      AND conname = 'fk_rdm_requirement_app_owner'
  ) THEN
    ALTER TABLE public.requirement_document_matches
      ADD CONSTRAINT fk_rdm_requirement_app_owner
      FOREIGN KEY (application_requirement_id, application_id, user_id)
      REFERENCES public.application_requirements(id, application_id, user_id)
      ON DELETE CASCADE;
  END IF;
END $$;
