# SUBMITSAFE Database & Data-Access Contract

This document defines the canonical PostgreSQL schema, status values, ownership guarantees, and Storage conventions shared across `frontend/`, `supabase/functions/`, and `supabase/migrations/`.

## Tables & Ownership Model

| Table | Ownership | Key Relationships |
| --- | --- | --- |
| `profiles` | User (`id = auth.uid()`) | `id -> auth.users(id) ON DELETE CASCADE` |
| `application_types` | System-managed (read-only) | Referenced by `requirement_templates`, `applications` |
| `requirement_templates` | System-managed (read-only) | `application_type_id -> application_types(id) ON DELETE CASCADE` |
| `application_requirements` *(proposed migration 0004)* | User (`user_id = auth.uid()`, `SELECT`-only for users) | `(application_id, user_id) -> applications(id, user_id) ON DELETE CASCADE`; optional `source_document_id -> documents(id) ON DELETE SET NULL` |
| `applications` | User (`user_id = auth.uid()`) | `application_type_id -> application_types(id) ON DELETE RESTRICT` |
| `documents` | User (`user_id = auth.uid()`; `SELECT` + restricted `INSERT` only for `authenticated` after migration `0009`) | `(application_id, user_id) -> applications(id, user_id) ON DELETE CASCADE`; hides `processing_token`/`processing_generation` from clients; durable `deleting` state via `0010` RPCs |
| `extraction_results` | Derived via `documents.user_id` (`SELECT`-only for users) | `document_id -> documents(id) ON DELETE CASCADE` |
| `verification_runs` | User (`user_id = auth.uid()`, `SELECT`-only for users) | `(application_id, user_id) -> applications(id, user_id) ON DELETE CASCADE` |
| `application_analysis_locks` *(proposed migrations 0005, 0007)* | Internal server lock (`service_role` RPCs only; no `PUBLIC`/`anon`/`authenticated` access) | `(application_id, user_id) -> applications(id, user_id) ON DELETE CASCADE`; PK `application_id`; `lock_token`, `lock_generation`, fenced `persist_fenced_verification_run` |
| `verification_findings` | Derived via `verification_runs.user_id` (`SELECT`-only for users) | `verification_run_id -> verification_runs(id) ON DELETE CASCADE`; optional `document_id -> documents(id) ON DELETE CASCADE`; optional `requirement_template_id -> requirement_templates(id) ON DELETE SET NULL` |

## Contract Rules for API & Frontend Callers

1. **Never pass or trust client `user_id`:**
   - Edge Functions must derive `userId` exclusively from `requireAuthenticatedUser(req)` (`auth.getUser()`).
   - Direct RLS writes on `applications`, `documents`, and `verification_runs` default `user_id` to `auth.uid()` and reject any mismatched `user_id`.
2. **Cross-tenant protection:**
   - Composite foreign keys `(application_id, user_id)` prevent attaching a `document` or `verification_run` to another user's `application`.
   - RLS on `verification_findings` verifies that an optional `document_id` belongs to both the authenticated user and the same `application_id` as the parent `verification_run`.
3. **System catalog, requirements & AI-record immutability for PostgREST callers:**
   - `application_types` and `requirement_templates` are `SELECT`-only for `authenticated` users and inaccessible to `anon`.
   - `application_requirements`, `extraction_results`, `verification_runs`, and `verification_findings` are strictly `SELECT`-only for `authenticated` users through RLS (no direct `INSERT`, `UPDATE`, or `DELETE` via PostgREST), preventing clients from forging `status = 'confirmed'` or manipulating AI outputs.
   - Authenticated Edge Functions perform `application_requirements` and AI-record writes server-side using `createServiceRoleClient()` (`_shared/service_client.ts`) only after verifying the caller's JWT (`requireAuthenticatedUser`) and verifying resource ownership (`assertOwnedApplication` / `assertOwnedDocument` / `getOwnedDocumentForProcessing`) via the user's RLS client.
4. **Private Storage contract:**
   - Bucket: `application-documents` (`public = false`, max 50 MiB, allowed MIME types: `application/pdf`, `image/jpeg`, `image/png`, `image/webp`).
   - Object key format: `{user_id}/{application_id}/{filename}` (3 path segments, non-empty filename, no `..`).
   - Clients must use authenticated Storage SDK calls or short-lived signed URLs—never public URLs.
   - Deleting a document must remove both the `storage.objects` object and the `public.documents` row (cascading to `extraction_results` and document-linked `verification_findings`).
5. **No document content in logs or run summaries:**
   - Edge Functions must not log `extracted_data`, OCR/Gemini raw text, or document evidence payloads, and `verification_runs.summary` must contain only high-level non-PII readiness status.

## Status & Enum Values

- **`applications.status`**: `draft` | `collecting_documents` | `verifying` | `ready` | `needs_attention` | `archived`
- **`documents.processing_status`**: `pending_upload` | `uploaded` | `processing` | `extracted` | `failed` | `deleting` *(migration `0010`: durable terminal state prior to Storage + DB deletion; extraction permanently rejected regardless of lease age; managed via `service_role`-only `begin_document_deletion_fenced`, `renew_document_deletion_lock`, `release_document_deletion_lock_fenced`)*
- **`extraction_results.extraction_status`**: `pending` | `processing` | `succeeded` | `failed`
- **`application_requirements.status`**: `proposed` | `confirmed` | `rejected`
- **`application_requirements.provenance_status`** *(proposed migration 0008)*: `ai_proposed` | `user_confirmed` | `verified_official` | `rejected` (`proposed` => `ai_proposed`, `rejected` => `rejected`, `confirmed` => `user_confirmed` | `verified_official`; `verified_official` requires non-NULL `https://` `official_source_url`; `accepted_formats` is non-NULL, non-empty, NULL-free subset of `['application/pdf','image/jpeg','image/png','image/webp']`)
- **`requirement_templates.provenance_status`** *(proposed migration 0008)*: `verified_official` | `starter_unverified` (`verified_official` requires both non-NULL `https://` `official_source_url` and `source_verified_at`; starter templates remain `starter_unverified` unverified guidance)
- **`verification_runs.status`**: `queued` | `running` | `completed` | `failed` (`is_stale` + `invalidated_at` track invalidated runs while preserving history)
- **`verification_runs.overall_readiness`**: `pending` | `ready` | `needs_attention` | `incomplete` | `not_ready`
- **`verification_findings.finding_type`**: `missing_document` | `expired_document` | `name_mismatch` | `date_inconsistency` | `unreadable_document` | `incomplete_information` | `requirement_not_met` | `other`
- **`verification_findings.severity`**: `info` | `warning` | `error` | `critical`
- **`verification_findings.user_review_status`**: `pending` | `acknowledged` | `resolved` | `dismissed`
