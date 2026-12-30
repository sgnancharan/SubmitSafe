-- SUBMITSAFE MVP Remediation (Proposed Additive Migration — Local Only, Not Applied)
-- Adds `processing_started_at` on `public.documents` to enable safe stale-lock
-- recovery for crashed/timed-out document extraction jobs without ever marking
-- slow active jobs as unreadable.
--
-- Keeps existing migrations 202612290001..202612300005 untouched.

ALTER TABLE public.documents
  ADD COLUMN processing_started_at timestamptz;

CREATE INDEX idx_documents_processing_lease
  ON public.documents (processing_status, processing_started_at)
  WHERE processing_status = 'processing';
