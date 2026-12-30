# Supabase (`SUBMITSAFE`)

This directory contains the Supabase CLI v3 configuration (`config.jsonc`), ordered PostgreSQL migrations (`migrations/`), and Deno Edge Functions (`functions/`).

## Migrations (`migrations/`)

Apply migrations strictly in filename order:

1. `202612290001_initial_schema.sql` — Core tables (`profiles`, `application_types`, `requirement_templates`, `applications`, `documents`, `extraction_results`, `verification_runs`, `verification_findings`), composite ownership foreign keys, constraints, indexes, `updated_at` triggers, and `on_auth_user_created` profile auto-provisioning.
2. `202612290002_rls_policies.sql` — Enables RLS on all 8 tables, revokes all `PUBLIC`/`anon`/`authenticated` default privileges first, grants `SELECT`-only on system catalogs (`application_types`, `requirement_templates`) and AI-generated tables (`extraction_results`, `verification_runs`, `verification_findings`), and enforces `auth.uid()` ownership policies.
3. `202612290003_storage_buckets_and_policies.sql` — Creates the private `application-documents` Storage bucket (`public = false`, 50 MiB max size, PDF/JPEG/PNG/WebP only) and owner-scoped `storage.objects` policies requiring the `{user_id}/{application_id}/{filename}` path layout.
4. `202612290004_application_requirements_and_scores.sql` — Adds `application_requirements` (`SELECT`-only for `authenticated` via RLS; mutations strictly via Edge Functions `service_role` after ownership verification) and persisted readiness score + stale-invalidation columns on `verification_runs`.

## Security Model Summary

- **No public buckets**: `application-documents` is private (`public = false`). Files are accessed only via authenticated RLS-authorized Storage requests or short-lived signed URLs.
- **No trusted client `user_id`**: Ownership defaults to `auth.uid()` and is enforced via RLS `WITH CHECK` policies and composite foreign keys `(application_id, user_id)`.
- **No direct user writes to system catalogs, requirements, or AI records**: `application_types`, `requirement_templates`, `application_requirements`, `extraction_results`, `verification_runs`, and `verification_findings` are `SELECT`-only for `authenticated` via PostgREST.
- **Server-only `service_role` for AI writes**: `SUPABASE_SERVICE_ROLE_KEY` is restricted exclusively to Edge Function secrets/runtime (`_shared/service_client.ts`) and used only after verifying the caller's JWT (`_shared/auth.ts`) and parent `application`/`document` ownership via RLS.

## Local Workflow Rules

- Commit `config.jsonc`, `migrations/`, and `functions/` (excluding `functions/.env`).
- Never commit `.temp/`, `.branches/`, `signing_keys.json`, or `.env` secret files.
- Always review migrations before applying (`supabase db push` or `supabase migration up`).
