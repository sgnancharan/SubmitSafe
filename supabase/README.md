# Supabase (`SUBMITSAFE`)

This directory contains the Supabase CLI v3 configuration (`config.jsonc`), ordered PostgreSQL migrations (`migrations/`), and Deno Edge Functions (`functions/`).

## Migrations (`migrations/`)

Apply migrations strictly in filename order:

1. `202612290001_initial_schema.sql` — Core tables (`profiles`, `application_types`, `requirement_templates`, `applications`, `documents`, `extraction_results`, `verification_runs`, `verification_findings`), composite ownership foreign keys, constraints, indexes, `updated_at` triggers, and `on_auth_user_created` profile auto-provisioning.
2. `202612290002_rls_policies.sql` — Enables RLS on all 8 tables, revokes all `PUBLIC`/`anon`/`authenticated` default privileges first, grants `SELECT`-only on system catalogs (`application_types`, `requirement_templates`) and AI-generated tables (`extraction_results`, `verification_runs`, `verification_findings`), and enforces `auth.uid()` ownership policies.
3. `202612290003_storage_buckets_and_policies.sql` — Creates the private `application-documents` Storage bucket (`public = false`, 50 MiB max size, PDF/JPEG/PNG/WebP only) and owner-scoped `storage.objects` policies requiring the `{user_id}/{application_id}/{filename}` path layout.
4. `202612290004_application_requirements_and_scores.sql` — Adds `application_requirements` (`SELECT`-only for `authenticated` via RLS; mutations strictly via Edge Functions `service_role` after ownership verification) and persisted readiness score + stale-invalidation columns on `verification_runs`.
5. `202612300005_application_analysis_locks.sql` — Adds `application_analysis_locks` (no `PUBLIC`/`anon`/`authenticated` privileges) and `service_role`-only `acquire_application_analysis_lock` / `release_application_analysis_lock` RPCs for atomic per-application `/analyze` and `/revalidate` lease locking.
6. `202612300006_document_processing_lease.sql` — Adds `processing_started_at` on `public.documents` for stale extraction lock recovery (`180s` lease) without marking active jobs unreadable.
7. `202612300007_lock_fencing.sql` — Adds monotonic lock generations, processing ownership tokens, lease renewal, and `FOR UPDATE`-fenced transactional persistence RPCs for both analysis runs and document extraction.
8. `202612300008_smart_checklist_metadata.sql` — Adds `is_mandatory`, non-empty `accepted_formats`, `validity_guidance`, `official_source_url`, `obtain_instructions`, and `provenance_status` invariants on `requirement_templates` and `application_requirements`.
9. `202612300009_documents_dml_lockdown.sql` *(local pending)* — Revokes direct `authenticated` `UPDATE`/`DELETE` on `public.documents`, restricts column-level `SELECT` (hiding `processing_token`/`processing_generation`), and locks `INSERT` to safe initial metadata/status.
10. `202612300010_document_deletion_state.sql` *(local pending)* — Extends `documents.processing_status` with durable `'deleting'`, hardens `claim_document_extraction_lock` to permanently reject `'deleting'` regardless of lease age, and adds `service_role`-only `begin_document_deletion_fenced`, `renew_document_deletion_lock`, and `release_document_deletion_lock_fenced` RPCs.
11. `seed.sql` — Idempotent starter `application_types` and minimal baseline `requirement_templates`.

## Security Model Summary

- **No public buckets**: `application-documents` is private (`public = false`). Files are accessed only via authenticated RLS-authorized Storage requests or short-lived signed URLs.
- **No trusted client `user_id`**: Ownership defaults to `auth.uid()` and is enforced via RLS `WITH CHECK` policies and composite foreign keys `(application_id, user_id)`.
- **No direct user writes to system catalogs, requirements, or AI records**: `application_types`, `requirement_templates`, `application_requirements`, `extraction_results`, `verification_runs`, and `verification_findings` are `SELECT`-only for `authenticated` via PostgREST.
- **Server-only `service_role` for AI writes**: `SUPABASE_SERVICE_ROLE_KEY` is restricted exclusively to Edge Function secrets/runtime (`_shared/service_client.ts`) and used only after verifying the caller's JWT (`_shared/auth.ts`) and parent `application`/`document` ownership via RLS.

## Local Workflow Rules

- Commit `config.jsonc`, `migrations/`, and `functions/` (excluding `functions/.env`).
- Never commit `.temp/`, `.branches/`, `signing_keys.json`, or `.env` secret files.
- Always review migrations before applying (`supabase db push` or `supabase migration up`).
