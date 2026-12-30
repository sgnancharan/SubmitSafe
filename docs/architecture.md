# SUBMITSAFE Architecture

## Overview

SUBMITSAFE is an AI-powered application document readiness platform structured as a single monorepo with strict separation between frontend presentation and serverless backend execution.

## Architectural Decisions

- **Monorepo**: All application layers, API contracts, database migrations, and documentation live under `SUBMITSAFE/`.
- **Frontend (`frontend/`)**: Next.js (App Router), TypeScript, Tailwind CSS, and `shadcn/ui`.
  - Handles user interface, authentication flows via Supabase Auth, direct private Storage uploads/downloads authorized by RLS, and invoking Supabase Edge Functions.
  - Only `NEXT_PUBLIC_*` browser-safe configuration is exposed to the client; never server secrets or service-role credentials.
- **Backend (`supabase/functions/`)**: Supabase Edge Functions running on Deno and TypeScript using official `@supabase/supabase-js` (`npm:@supabase/supabase-js@^2`).
  - Houses server-side business logic, validation, and Google Gemini API orchestration.
  - Shared Edge Function utilities live in `supabase/functions/_shared/` (`auth.ts`, `cors.ts`, `env.ts`, `response.ts`).
- **Database & Infrastructure (`supabase/`)**:
  - **Supabase PostgreSQL**: Primary relational database with Row Level Security (RLS), managed via SQL migrations in `supabase/migrations/`.
  - **Supabase Auth**: User authentication and session management.
  - **Supabase Storage**: Private `application-documents` bucket (`public = false`) secured by owner-scoped storage RLS policies.
  - **Google Gemini API**: Called exclusively from server-side Edge Functions using `_shared/gemini.ts`, which resolves the model from `GEMINI_MODEL` (defaulting to `gemini-3.5-flash-lite`) rather than hardcoding models per function. Neither `GEMINI_API_KEY` nor `GEMINI_MODEL` is exposed via frontend environment variables.
- **No Separate Backend**: There is no FastAPI server, no Express/Node microservice, and no external database.

## Database Schema & Relationships

```text
auth.users (1) ──< (1) profiles
auth.users (1) ──< (*) applications >── (1) application_types (1) ──< (*) requirement_templates
                         │
                         ├──< (*) documents ──< (*) extraction_results
                         │          │
                         │          └┄┄┄< (*) verification_findings (optional FK, ON DELETE CASCADE)
                         │                     ▲
                         └──< (*) verification_runs ──┘
```

- **System-managed catalogs**: `application_types` (`slug`, `name`, `description`, `is_active`) and `requirement_templates` (`code`, `title`, `is_mandatory`, `accepted_formats`, `validity_guidance`, `official_source_url`, `obtain_instructions`, `provenance_status`, `required_document_type`, `validation_rules`, `source_reference`, `source_verified_at`). Starter rows are tagged `starter_unverified` (unverified guidance, never confirmed requirements). Read-only to authenticated users; write privileges are revoked from `anon` and `authenticated`.
- **Grounded Student Assistant (`assistant`)**: Reloads authoritative application context via RLS on every request, treats `conversationHistory` as untrusted context, verifies `citedUrls` strictly against DB `official_source_url` allowlists, and separates `confirmedFacts`, `verifiedOfficialGuidance`, `unverifiedStarterGuidance`, `aiSuggestions`, and `cannotVerify`.
- **User-owned workspace tables**:
  - `profiles`: 1:1 with `auth.users`, auto-created via `on_auth_user_created` (`handle_new_user`).
  - `applications`: User applications linked to an `application_type_id`. Exposes `UNIQUE (id, user_id)` so child records cannot attach to another user's application.
  - `documents`: Metadata for files stored in `application-documents`. Composite FK `(application_id, user_id) REFERENCES applications(id, user_id)` and `storage_path` CHECK constraints guarantee owner-aligned paths (`{user_id}/{application_id}/{filename}`).
  - `extraction_results`: Structured AI extraction JSON (`extracted_data`) linked to `documents`.
  - `verification_runs`: Readiness evaluation runs linked via composite FK `(application_id, user_id) REFERENCES applications(id, user_id)`.
  - `verification_findings`: Actionable findings for a `verification_run_id`, with optional `document_id` (`ON DELETE CASCADE` to prevent retaining personal document evidence after deletion) and optional `requirement_template_id` (`ON DELETE SET NULL`).

## Private Storage Layout

- Bucket ID: `application-documents` (`public = false`, 50 MiB max object size, restricted to `application/pdf`, `image/jpeg`, `image/png`, `image/webp`).
- Canonical object key format: `{user_id}/{application_id}/{filename}` (no `..` traversal segments).
- Storage RLS policies on `storage.objects` restrict `SELECT`, `INSERT`, `UPDATE`, and `DELETE` to authenticated users matching `(storage.foldername(name))[1] = auth.uid()::text`, and `INSERT`/`UPDATE` additionally verify ownership of `applications.id = (storage.foldername(name))[2]`.

## Security, Privacy & Authentication Model

1. **Public vs. Authenticated Endpoints**:
   - `GET /functions/v1/health` is intentionally public (`verify_jwt: false` in `supabase/config.jsonc`) and returns only minimal liveness metadata without exposing secrets or internal configuration state.
   - All application, document, verification, and report Edge Functions MUST require valid Supabase Auth JWT authentication via `requireAuthenticatedUser(req)` in `supabase/functions/_shared/auth.ts`.
2. **JWT Verification & Identity Derivation**:
   - `requireAuthenticatedUser(req)` extracts the `Authorization: Bearer <JWT>` header, initializes an RLS-scoped `@supabase/supabase-js` client (`SUPABASE_URL` + `SUPABASE_ANON_KEY` + caller `Authorization` header), and validates the token via `supabase.auth.getUser(token)`.
   - User identity (`userId`) is ALWAYS derived strictly from the verified `user.id` returned by Supabase Auth—never from request bodies, query parameters, or unverified headers. Database columns (`applications.user_id`, `documents.user_id`, `verification_runs.user_id`) also default to `auth.uid()` and are verified in RLS `WITH CHECK` clauses.
3. **CORS Policy**:
   - Authenticated Edge Functions never return `Access-Control-Allow-Origin: *`. They enforce an explicit `ALLOWED_ORIGINS` allowlist (defaulting only to local dev `http://localhost:3000` and `http://127.0.0.1:3000` when unset).
   - Wildcard CORS (`*`) is restricted solely to the public unauthenticated `health` probe.
4. **Least Privilege & Server-Controlled Write Protection**:
   - `application_types` and `requirement_templates` are read-only (`SELECT`) for `authenticated`.
   - User-owned workflow state derived from AI pipelines (`application_requirements`, `extraction_results`, `verification_runs`, `verification_findings`) grants **only `SELECT`** to `authenticated` (gated by RLS) and **zero** `INSERT`, `UPDATE`, or `DELETE` privileges via PostgREST, preventing users from tampering with extraction outputs, readiness results, or requirement confirmation states.
   - Server-side writes to `application_requirements` and AI-generated tables occur exclusively inside authenticated Supabase Edge Functions (`requirements`, `templates`, `documents`, `analyze`, `revalidate`, `findings`) via `createServiceRoleClient()` (`supabase/functions/_shared/service_client.ts`), which uses `SUPABASE_SERVICE_ROLE_KEY` injected into the Edge Runtime (never exposed to the frontend). Every Edge Function using `service_role` MUST first verify the caller's JWT (`requireAuthenticatedUser(req)`) and verify ownership of the target `application` / `document` / `requirement` using the caller's RLS client, deriving `user_id` strictly from `authContext.userId`.
   - Application-level `/analyze` and `/revalidate` concurrency is serialized per `application_id` through `public.application_analysis_locks` and `SECURITY DEFINER` PostgreSQL RPCs (`acquire_application_analysis_lock`, `renew_application_analysis_lock`, `persist_fenced_verification_run`, `release_application_analysis_lock`, restricted exclusively to `service_role`). Locks use server-generated `lock_token` UUIDs, monotonic `lock_generation` counters, and a PostgreSQL server-clock `expires_at` lease (`180s` default) verified `FOR UPDATE` inside `persist_fenced_verification_run` so expired/stale workers cannot commit results, overwrite newer runs, or release newer locks.
   - Document extraction concurrency uses `documents.processing_token` + `processing_generation` + `processing_started_at` through `service_role`-only RPCs (`claim_document_extraction_lock`, `renew_document_extraction_lock`, `complete_document_extraction_fenced`, `fail_document_extraction_fenced`) so a late or failing stale worker can never overwrite a reclaimed or completed extraction.
   - Document deletion/replacement (`0009`/`0010`) revokes direct `authenticated` `UPDATE`/`DELETE` on `public.documents` and hides `processing_token`/`processing_generation` from client `SELECT`. Deletion atomically enters durable `processing_status = 'deleting'` via `service_role`-only `begin_document_deletion_fenced`, `renew_document_deletion_lock`, and `release_document_deletion_lock_fenced`; `claim_document_extraction_lock` permanently rejects `'deleting'` regardless of lease age, preventing ambiguous/delayed Storage `DELETE` calls from ever racing with extraction.
   - Extracted document contents (`extraction_results.extracted_data`, file bytes, and finding `evidence`) must NEVER be written to application logs or Edge Function console output.
   - `verification_runs.summary` must remain high-level readiness status/counts without personal document excerpts, and document deletion workflows must remove both the `storage.objects` file and the `public.documents` row (which cascades to `extraction_results` and document-tied `verification_findings`).

## Directory Responsibilities

| Path | Responsibility |
| --- | --- |
| `frontend/` | Next.js web application and UI components |
| `supabase/config.jsonc` | Supabase CLI v3 project and local runtime configuration |
| `supabase/functions/` | Deno TypeScript Edge Functions and shared utilities |
| `supabase/migrations/` | Ordered PostgreSQL schema, RLS, and Storage migrations |
| `contracts/` | Request/response schemas, OpenAPI spec, database contract, and shared TypeScript types |
| `docs/` | Architecture notes and developer documentation |
