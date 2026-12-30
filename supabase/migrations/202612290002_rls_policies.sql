-- SUBMITSAFE Phase 2: Row Level Security (RLS) & Least-Privilege Grants
-- Enforces strict per-user ownership using (SELECT auth.uid()) and prevents
-- users from modifying system-managed application types or requirement templates.

-- ============================================================================
-- 1. Enable RLS on Every Table
-- ============================================================================

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.application_types ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.requirement_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.applications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.extraction_results ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.verification_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.verification_findings ENABLE ROW LEVEL SECURITY;

-- ============================================================================
-- 2. Explicit Least-Privilege Table Grants
-- ============================================================================

-- Revoke all default/inherited privileges (including TRUNCATE, REFERENCES, TRIGGER) first.
REVOKE ALL ON public.profiles FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.application_types FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.requirement_templates FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.applications FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.documents FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.extraction_results FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.verification_runs FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.verification_findings FROM PUBLIC, anon, authenticated;

-- System-managed catalog tables are strictly read-only for authenticated users.
GRANT SELECT ON public.application_types TO authenticated;
GRANT SELECT ON public.requirement_templates TO authenticated;

-- User-owned tables receive only the minimum DML privileges gated by RLS.
GRANT SELECT, INSERT, UPDATE ON public.profiles TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.applications TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.documents TO authenticated;

-- AI-generated tables are strictly read-only (SELECT) for authenticated users via PostgREST.
-- Writes occur exclusively server-side from authenticated Edge Functions via `service_role`
-- (which retains default Supabase privileges and is not revoked above).
GRANT SELECT ON public.extraction_results TO authenticated;
GRANT SELECT ON public.verification_runs TO authenticated;
GRANT SELECT ON public.verification_findings TO authenticated;

-- ============================================================================
-- 3. Profiles Policies (Owner = auth.uid())
-- ============================================================================

CREATE POLICY "profiles_select_own"
  ON public.profiles
  FOR SELECT
  TO authenticated
  USING (id = (SELECT auth.uid()));

CREATE POLICY "profiles_insert_own"
  ON public.profiles
  FOR INSERT
  TO authenticated
  WITH CHECK (id = (SELECT auth.uid()));

CREATE POLICY "profiles_update_own"
  ON public.profiles
  FOR UPDATE
  TO authenticated
  USING (id = (SELECT auth.uid()))
  WITH CHECK (id = (SELECT auth.uid()));

-- ============================================================================
-- 4. System-Managed Catalog Policies (Read-Only for Authenticated Users)
-- ============================================================================

CREATE POLICY "application_types_select_active_or_used"
  ON public.application_types
  FOR SELECT
  TO authenticated
  USING (
    is_active = true
    OR EXISTS (
      SELECT 1
      FROM public.applications a
      WHERE a.application_type_id = application_types.id
        AND a.user_id = (SELECT auth.uid())
    )
  );

CREATE POLICY "requirement_templates_select_active_or_referenced"
  ON public.requirement_templates
  FOR SELECT
  TO authenticated
  USING (
    (
      is_active = true
      AND EXISTS (
        SELECT 1
        FROM public.application_types atype
        WHERE atype.id = requirement_templates.application_type_id
          AND atype.is_active = true
      )
    )
    OR EXISTS (
      SELECT 1
      FROM public.applications a
      WHERE a.application_type_id = requirement_templates.application_type_id
        AND a.user_id = (SELECT auth.uid())
    )
  );

-- ============================================================================
-- 5. Applications Policies
-- ============================================================================

CREATE POLICY "applications_select_own"
  ON public.applications
  FOR SELECT
  TO authenticated
  USING (user_id = (SELECT auth.uid()));

CREATE POLICY "applications_insert_own"
  ON public.applications
  FOR INSERT
  TO authenticated
  WITH CHECK (user_id = (SELECT auth.uid()));

CREATE POLICY "applications_update_own"
  ON public.applications
  FOR UPDATE
  TO authenticated
  USING (user_id = (SELECT auth.uid()))
  WITH CHECK (user_id = (SELECT auth.uid()));

CREATE POLICY "applications_delete_own"
  ON public.applications
  FOR DELETE
  TO authenticated
  USING (user_id = (SELECT auth.uid()));

-- ============================================================================
-- 6. Documents Policies
-- ============================================================================

CREATE POLICY "documents_select_own"
  ON public.documents
  FOR SELECT
  TO authenticated
  USING (user_id = (SELECT auth.uid()));

CREATE POLICY "documents_insert_own"
  ON public.documents
  FOR INSERT
  TO authenticated
  WITH CHECK (
    user_id = (SELECT auth.uid())
    AND EXISTS (
      SELECT 1
      FROM public.applications a
      WHERE a.id = documents.application_id
        AND a.user_id = (SELECT auth.uid())
    )
  );

CREATE POLICY "documents_update_own"
  ON public.documents
  FOR UPDATE
  TO authenticated
  USING (user_id = (SELECT auth.uid()))
  WITH CHECK (
    user_id = (SELECT auth.uid())
    AND EXISTS (
      SELECT 1
      FROM public.applications a
      WHERE a.id = documents.application_id
        AND a.user_id = (SELECT auth.uid())
    )
  );

CREATE POLICY "documents_delete_own"
  ON public.documents
  FOR DELETE
  TO authenticated
  USING (user_id = (SELECT auth.uid()));

-- ============================================================================
-- 7. Extraction Results Policies (Read-Only for Users; Derived from Documents)
-- ============================================================================

CREATE POLICY "extraction_results_select_own"
  ON public.extraction_results
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.documents d
      WHERE d.id = extraction_results.document_id
        AND d.user_id = (SELECT auth.uid())
    )
  );

-- ============================================================================
-- 8. Verification Runs Policies (Read-Only for Users)
-- ============================================================================

CREATE POLICY "verification_runs_select_own"
  ON public.verification_runs
  FOR SELECT
  TO authenticated
  USING (user_id = (SELECT auth.uid()));

-- ============================================================================
-- 9. Verification Findings Policies (Read-Only for Users)
-- ============================================================================

CREATE POLICY "verification_findings_select_own"
  ON public.verification_findings
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.verification_runs vr
      WHERE vr.id = verification_findings.verification_run_id
        AND vr.user_id = (SELECT auth.uid())
    )
  );
