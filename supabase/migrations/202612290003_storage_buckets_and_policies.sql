-- SUBMITSAFE Phase 2: Private Storage Bucket & Owner-Scoped Policies
-- Enforces private storage for `application-documents` using folder structure:
--   {user_id}/{application_id}/{filename}
-- Note: Supabase manages RLS on `storage.objects`; do not alter `storage.objects` ownership.

-- ============================================================================
-- 1. Private Bucket Configuration
-- ============================================================================

INSERT INTO storage.buckets (
  id,
  name,
  public,
  file_size_limit,
  allowed_mime_types
)
VALUES (
  'application-documents',
  'application-documents',
  false,
  52428800,
  ARRAY[
    'application/pdf',
    'image/jpeg',
    'image/png',
    'image/webp'
  ]
)
ON CONFLICT (id) DO UPDATE
SET
  public = false,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

-- ============================================================================
-- 2. Owner-Scoped Storage Object Policies
-- ============================================================================

CREATE POLICY "application_documents_select_own"
  ON storage.objects
  FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'application-documents'
    AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
  );

CREATE POLICY "application_documents_insert_own"
  ON storage.objects
  FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'application-documents'
    AND position('..' IN name) = 0
    AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
    AND array_length(storage.foldername(name), 1) = 2
    AND length(btrim(split_part(name, '/', 3))) > 0
    AND EXISTS (
      SELECT 1
      FROM public.applications a
      WHERE a.id::text = (storage.foldername(name))[2]
        AND a.user_id = (SELECT auth.uid())
    )
  );

CREATE POLICY "application_documents_update_own"
  ON storage.objects
  FOR UPDATE
  TO authenticated
  USING (
    bucket_id = 'application-documents'
    AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
  )
  WITH CHECK (
    bucket_id = 'application-documents'
    AND position('..' IN name) = 0
    AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
    AND array_length(storage.foldername(name), 1) = 2
    AND length(btrim(split_part(name, '/', 3))) > 0
    AND EXISTS (
      SELECT 1
      FROM public.applications a
      WHERE a.id::text = (storage.foldername(name))[2]
        AND a.user_id = (SELECT auth.uid())
    )
  );

CREATE POLICY "application_documents_delete_own"
  ON storage.objects
  FOR DELETE
  TO authenticated
  USING (
    bucket_id = 'application-documents'
    AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
  );
