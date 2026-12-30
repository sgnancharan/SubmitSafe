-- SUBMITSAFE Security Remediation BH-01 (Local Only — Not Applied Remotely)
-- Locks down direct PostgREST DML on `public.documents` so authenticated users:
--   1. Can SELECT only their own safe document metadata columns (excluding
--      internal lock fields `processing_token` and `processing_generation`).
--   2. Can INSERT only safe initial metadata columns for their own application,
--      enforced to `document_type = 'unknown'`, `processing_status = 'uploaded'`,
--      and NULL/zero internal lock fields.
--   3. Cannot directly UPDATE or DELETE document rows through PostgREST;
--      all lifecycle mutations and deletions must go through authenticated
--      Supabase Edge Functions (`documents`) using `service_role` after JWT
--      and RLS ownership validation.
--
-- Keeps existing migrations 202612290001..202612300008 untouched.

-- ============================================================================
-- 1. Revoke Table-Level Privileges & Re-Grant Least-Privilege Column Access
-- ============================================================================

REVOKE ALL ON public.documents FROM PUBLIC, anon, authenticated;

-- Hide internal server lock fields (`processing_token`, `processing_generation`)
-- from authenticated PostgREST callers while keeping all metadata columns
-- needed by the frontend and RLS-scoped Edge Function ownership checks.
GRANT SELECT (
  id,
  application_id,
  user_id,
  original_filename,
  storage_path,
  mime_type,
  file_size,
  document_type,
  processing_status,
  processing_started_at,
  uploaded_at
) ON public.documents TO authenticated;

-- Preserve direct client metadata registration after private Storage upload.
-- `user_id` defaults to `auth.uid()` and cannot be supplied by the client.
-- `document_type` and `processing_status` are included solely for
-- compatibility with the existing upload workflow and are strictly constrained
-- in the `documents_insert_own` RLS policy below.
GRANT INSERT (
  application_id,
  original_filename,
  storage_path,
  mime_type,
  file_size,
  document_type,
  processing_status
) ON public.documents TO authenticated;

-- ============================================================================
-- 2. Remove Direct Authenticated UPDATE / DELETE Policies & Harden INSERT
-- ============================================================================

DROP POLICY IF EXISTS "documents_update_own" ON public.documents;
DROP POLICY IF EXISTS "documents_delete_own" ON public.documents;
DROP POLICY IF EXISTS "documents_insert_own" ON public.documents;

CREATE POLICY "documents_insert_own"
  ON public.documents
  FOR INSERT
  TO authenticated
  WITH CHECK (
    user_id = (SELECT auth.uid())
    AND document_type = 'unknown'
    AND processing_status = 'uploaded'
    AND processing_started_at IS NULL
    AND processing_token IS NULL
    AND processing_generation = 0
    AND EXISTS (
      SELECT 1
      FROM public.applications a
      WHERE a.id = documents.application_id
        AND a.user_id = (SELECT auth.uid())
    )
  );
