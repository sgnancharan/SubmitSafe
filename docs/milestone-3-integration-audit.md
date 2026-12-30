# SUBMITSAFE — Milestone 3 Backend Integration Readiness Audit

**Date:** 2026-12-30  
**Branch audited:** `backend-dev`  
**Scope:** Read-only audit of Supabase Edge Functions, migrations `0001`–`0004`, `contracts/`, `supabase/config.jsonc`, environment templates/setup, and `frontend/` integration layer (`edge-client.ts`, `server-queries.ts`, workspace components).

---

## Executive Summary

The local backend foundation (`supabase/functions/` and remediated migration `0004`) aligns cleanly with `contracts/types.ts`, `frontend/src/lib/api/edge-client.ts`, and `frontend/src/lib/workspace/server-queries.ts` on authentication, JWT identity derivation, strict CORS, owner-scoped RLS/Storage paths, and server-side `service_role` writes.

However, **live Milestone 3 integration is currently blocked** by unapplied migration `0004`, 6 undeployed Edge Functions, and an empty `application_types` catalog (`supabase/seed.sql` missing). In addition, code inspection uncovered several concurrency, state-invalidation, and validation bugs in the Edge Function layer that should be fixed in the next backend milestone.

### Verification Status Summary

| Audit Area | Status | Notes |
| --- | --- | --- |
| 1. Edge routes, HTTP methods, validation | Pass with minor gaps | Invalid `status` coercion in `/templates/confirm` |
| 2. Frontend API client & contracts | Aligned | `openapi.yaml` response schemas need `$ref` detail; `documentIds` partial-run hazard |
| 3. Auth headers, JWT, CORS | Pass | Asymmetric JWT in-function `getUser(token)`; strict `ALLOWED_ORIGINS` |
| 4. Upload, Storage paths, processing | Pass with reliability risk | Stuck `processing_status = 'processing'` has no timeout recovery |
| 5. Requirements extraction & confirmation | Remediated locally | Missing stale-run invalidation on `/templates/confirm` |
| 6. Analysis, revalidation, findings, scoring | Needs fixes | False `unreadable` finding on in-progress extraction; `/analyze` keeps prior runs non-stale |
| 7. Concurrency & idempotency | Needs fixes | No per-application lock for concurrent `/analyze` or `/revalidate`; `replace` vs in-flight `processing` race |
| 8. Error handling & recovery | Solid baseline | Safe non-atomic Storage-first delete with `503` retry; minor clock-skew risk on `invalidated_at` |
| 9. Migration `0004` compatibility | Compatible locally, **blocked remotely** | `0004` not applied on `qhhsoqvzfavzzzxxipki`; frontend degrades gracefully (`migration0004Pending`) |
| 10. Local/remote env & seed readiness | **Blocked on catalog seed** | Env vars present locally; `supabase/seed.sql` missing (`application_types` empty) |

---

## Verified Issues & Potential Risks

### Critical

#### C1. Remote Schema & Edge Deployment Prerequisites Missing (Verified)
- **Locations:**
  - `supabase/migrations/202612290004_application_requirements_and_scores.sql` (unapplied remotely)
  - `supabase/functions/{documents,requirements,templates,analyze,revalidate,findings}/` (not deployed remotely; only `health` is deployed)
- **What is wrong:** The remote Supabase project (`qhhsoqvzfavzzzxxipki`) only has migrations `0001`–`0003` and the `health` function. While `frontend/src/lib/workspace/server-queries.ts:266-329` catches missing `0004` tables/columns (`migration0004Pending = true`), every interactive workspace Edge call (`requirements/extract`, `templates/confirm`, `documents/*`, `analyze`, `revalidate`, `findings/review`) will fail against remote Supabase until `0004` is applied and all 6 functions are deployed.
- **Reproduction:** Sign in on Next.js (`http://localhost:3000`), open `/dashboard/applications/[id]`, and trigger Classify/Extract/Extract Requirements/Analyze against the linked remote project.
- **Recommended fix:** Apply remediated `0004` remotely and deploy all 6 authenticated Edge Functions via `supabase functions deploy <name> --use-api` during the next approved deployment step.

---

### High

#### H1. Concurrent/In-Progress Extraction Caught as Permanent "Unreadable" Failure in Analysis (Verified)
- **Locations:**
  - `supabase/functions/_shared/analysis_service.ts:254-293`
  - `supabase/functions/_shared/extraction_pipeline.ts:272-288`
- **What is wrong:** `processOwnedDocument` correctly rejects concurrent work by throwing `Error("EXTRACTION_IN_PROGRESS")`. However, `runApplicationAnalysis` wraps `processOwnedDocument` in a blanket `try { ... } catch { ... }` (`analysis_service.ts:273-290`) that treats **any** thrown error—including `EXTRACTION_IN_PROGRESS`—as `extractionStatus: "failed"`, `qualityStatus: "unreadable"`, and `qualityIssues: ["Document extraction failed"]`, persisting a penalized `verification_runs` row with false `unreadable_document` error findings.
- **Reproduction:** Click **Extract** on a newly uploaded PDF (`POST /functions/v1/documents/extract`) and immediately click **Run Readiness Analysis** (`POST /functions/v1/analyze`) before extraction finishes, or trigger two concurrent `/analyze` calls.
- **Recommended fix:** In `analysis_service.ts:273`, detect `EXTRACTION_IN_PROGRESS` and return `409 EXTRACTION_IN_PROGRESS` (instead of recording a false `unreadable_document` finding), or await/skip cleanly without persisting a failed/penalized run.

#### H2. No Application-Level Concurrency Guard on `/analyze` and `/revalidate` (Verified)
- **Locations:**
  - `supabase/functions/_shared/analysis_service.ts:64-396`
  - `supabase/functions/analyze/handler.ts:105-120`
  - `supabase/functions/revalidate/handler.ts:89-105`
- **What is wrong:** Unlike `documents` (which uses an atomic `processing_status <> 'processing'` claim), `runApplicationAnalysis` has no per-application lock or in-flight guard. Two concurrent `/analyze` or `/revalidate` calls race on `processOwnedDocument` (triggering H1) and can both insert `is_stale = false` rows into `verification_runs` out of order.
- **Reproduction:** Open the same application in two tabs (or send two simultaneous `POST /functions/v1/revalidate` requests) while documents require extraction.
- **Recommended fix:** Acquire an advisory lock / `applications.status = 'verifying'` atomic claim (with safe rollback on error and timeout guard) or serialize runs per `application_id` before processing documents.

#### H3. `POST /templates/confirm` Does Not Invalidate Prior Verification Runs (Verified)
- **Locations:**
  - `supabase/functions/templates/handler.ts:294-331`
  - `contracts/openapi.yaml:201` & `frontend/src/lib/api/edge-client.ts:349` (`invalidationReason: "template_updated"`)
- **What is wrong:** Confirming, editing (`requiredDocumentType`, `validationRules`), or rejecting requirements via `POST /functions/v1/templates/confirm` mutates the authoritative checklist, yet never marks existing non-stale `verification_runs` as `is_stale = true` (`invalidated_at`) or resets `applications.status`.
- **Reproduction:** Run `/analyze` and receive `100/100` (`ready`). Extract and confirm a new requirement via `/templates/confirm`. Reload the workspace: the previous `100/100` `ready` run still appears `Current` (`is_stale = false`).
- **Recommended fix:** After updating `application_requirements` in `templates/handler.ts`, mark non-stale `verification_runs` for `applicationId` as `is_stale = true, invalidated_at = nowIso` and update `applications.status` to `'collecting_documents'` when appropriate.

#### H4. Stuck `processing_status = 'processing'` Lock Has No Stale-Timeout Recovery (Potential Risk)
- **Locations:**
  - `supabase/functions/_shared/extraction_pipeline.ts:272-288,356-364`
  - `supabase/migrations/202612290001_initial_schema.sql:80-115` (`documents` has `uploaded_at` only; no `updated_at`)
- **What is wrong:** If an Edge worker crashes or is terminated by the 150s gateway timeout or 256 MB memory ceiling while `processOwnedDocument` is awaiting Gemini (`up to 3 retries x 50s`), the `catch` block never runs. The document remains stuck at `processing_status = 'processing'`, causing every future `/documents/classify` and `/documents/extract` call on that document to return `409 EXTRACTION_IN_PROGRESS` permanently.
- **Reproduction:** Process a slow/complex multi-page PDF near the 150s Edge timeout so the runtime terminates mid-request.
- **Recommended fix:** Track a processing timestamp (e.g., via an additive column/updated timestamp or pending `extraction_results` row `created_at`) so locks older than ~180s can be safely reclaimed on retry.

#### H5. Missing `application_types` Seed Data & Missing `supabase/seed.sql` Blocks Application Creation (Verified)
- **Locations:**
  - `supabase/config.jsonc:77` (`"seed": { "enabled": true, "sql_paths": ["./seed.sql"] }`)
  - `supabase/` (`seed.sql` does not exist)
  - `frontend/src/components/dashboard/dashboard-applications.tsx:152-165`
- **What is wrong:** `application_types` has zero rows until seeded, and `supabase/seed.sql` is missing. Without at least one active row in `public.application_types`, the Dashboard disables application creation, preventing end-to-end integration testing of uploads, requirements, and analysis.
- **Reproduction:** Sign in to `/dashboard` against an unseeded database; the "Start a new application check" form displays the empty-catalog warning and cannot submit.
- **Recommended fix:** Create an idempotent `supabase/seed.sql` (`ON CONFLICT (slug) DO NOTHING`) with starter `application_types` (and optional `requirement_templates`) for local/remote onboarding.

---

### Medium

#### M1. `POST /templates/confirm` Silently Coerces Invalid `status` Strings to `"confirmed"` (Verified)
- **Location:** `supabase/functions/templates/handler.ts:245`
- **What is wrong:** `const status = item.status === "rejected" ? "rejected" : "confirmed";` accepts any non-`"rejected"` value (e.g., `"proposed"`, `"pending"`, typos, or omitted `status`) and confirms the requirement instead of returning `400 INVALID_STATUS`.
- **Reproduction:** Send `POST /functions/v1/templates/confirm` with `{ id, status: "proposed" }`: returns `200` and marks the requirement `confirmed`.
- **Recommended fix:** Strictly validate `item.status === "confirmed" || item.status === "rejected"` and return `400` on invalid values.

#### M2. Repeated `POST /analyze` Calls Leave Multiple Runs Marked `is_stale = false` (Verified)
- **Locations:**
  - `supabase/functions/analyze/handler.ts:112` (`invalidatePreviousRuns: false`)
  - `frontend/src/components/workspace/analysis-panel.tsx:282-286`
- **What is wrong:** Running `POST /analyze` multiple times (e.g., after uploading additional documents without deleting/replacing old ones) persists a new `verification_runs` row without marking prior runs `is_stale = true`. Multiple historical runs then display `"Current"` in the UI and remain active in `verification_runs`.
- **Reproduction:** Run **Run Readiness Analysis**, upload another document, and run **Run Readiness Analysis** again via `/analyze`.
- **Recommended fix:** Either set `invalidatePreviousRuns: true` in `analyze/handler.ts` or ensure any new non-scoped run supersedes earlier active runs for the application.

#### M3. `POST /analyze` with Partial `documentIds` Persists Penalized Application-Wide Score (Verified)
- **Locations:**
  - `supabase/functions/analyze/handler.ts:46-88`
  - `supabase/functions/_shared/analysis_service.ts:163-167`
  - `contracts/openapi.yaml:171-175`
- **What is wrong:** If a caller supplies `documentIds: [doc1]` on a 2-document application, `scopedDocs` omits `doc2` from `evaluateApplicationVerification`, generating critical `missing_document` findings for `doc2`'s requirements and overwriting `applications.status` and `verification_runs` with a partial-subset score. (Current frontend code does not pass `documentIds`, so UI users are not exposed today.)
- **Reproduction:** Call `POST /functions/v1/analyze` with `{ applicationId, documentIds: [singleDocId] }` when a second confirmed requirement relies on a second uploaded document.
- **Recommended fix:** Use `documentIds` only to scope which documents are (re-)extracted before scoring, while passing **all** owned application documents into `evaluateApplicationVerification`.

#### M4. `POST /documents/replace` & `DELETE /documents/:id` Do Not Guard Against Active `processing` State (Verified)
- **Location:** `supabase/functions/documents/handler.ts:70-143,195-245,285-355`
- **What is wrong:** Neither `replace` nor `delete` checks `doc.processing_status === 'processing'` before deleting the Storage object and `documents` row. Deleting/replacing a document mid-extraction causes the in-flight Gemini/extraction request to fail on FK/Storage lookup.
- **Reproduction:** Start `POST /documents/extract` on a large file and immediately invoke `DELETE /documents/:id` or `POST /documents/replace`.
- **Recommended fix:** Reject (`409 EXTRACTION_IN_PROGRESS`) when `doc.processing_status === 'processing'` (once H4 timeout recovery is also present).

#### M5. `ALLOWED_ORIGINS` Configured Only for Localhost Origins (Verified)
- **Locations:**
  - `supabase/functions/.env` & `supabase/functions/.env.example:13`
  - `supabase/functions/_shared/cors.ts:40-78`
- **What is wrong:** `ALLOWED_ORIGINS` currently includes only `http://localhost:3000,http://127.0.0.1:3000`. Any preview/production frontend origin (e.g., Vercel) or non-`3000` local port will be denied `Access-Control-Allow-Origin`.
- **Recommended fix:** Keep local origins for local development and update the remote `ALLOWED_ORIGINS` Edge secret before deploying the frontend beyond localhost.

---

### Low

#### L1. `POST /requirements/extract` Does Not Map `UNSUPPORTED_DOCUMENT_MIME_TYPE` to `422` (Verified)
- **Location:** `supabase/functions/requirements/handler.ts:225-257` (compare `documents/handler.ts:427-434`)
- **What is wrong:** Unsupported MIME errors fall through to `502 REQUIREMENT_EXTRACTION_FAILED` instead of `422 UNSUPPORTED_MEDIA_TYPE`.
- **Recommended fix:** Explicitly catch `"UNSUPPORTED_DOCUMENT_MIME_TYPE"` and return `422`.

#### L2. `POST /documents/classify` Discards Full Extraction Payload (Verified)
- **Locations:** `supabase/functions/documents/handler.ts:375`, `supabase/functions/_shared/extraction_pipeline.ts:305-347`
- **What is wrong:** `classify` runs the same Gemini `CLASSIFICATION_AND_EXTRACTION_SCHEMA` call as `extract`, then discards `extractedFields` and `qualityStatus` (`persistExtractionResult: false`), forcing a second Gemini call when the user next clicks **Extract** or **Run Readiness Analysis**.
- **Recommended fix:** Either use a lighter classification prompt for `/classify` or persist the extraction result when complete so `/analyze` can reuse it.

#### L3. `contracts/openapi.yaml` Omits Detailed Response Schemas (Verified)
- **Location:** `contracts/openapi.yaml:36-297`
- **What is wrong:** `/templates`, `/templates/confirm`, `/requirements/extract`, `/documents/*`, `/findings/review`, and nested fields of `AnalyzeApplicationResponse` use generic `type: object` / `type: array` rather than full component schemas aligned with `contracts/types.ts`.
- **Recommended fix:** Expand `components.schemas` in `contracts/openapi.yaml` with `ApplicationRequirement`, `VerificationFinding`, `ReadinessScoreBreakdown`, and per-endpoint response schemas.

#### L4. Browser Edge Client Does Not Auto-Refresh Near-Expiry Tokens on `401` (Potential Risk)
- **Location:** `frontend/src/lib/api/browser-edge-client.ts:11-14`
- **What is wrong:** `getAccessToken` calls `supabase.auth.getSession()`, which returns the locally cached session token without forcing a refresh if close to expiration.
- **Recommended fix:** Coordinate with the frontend developer on refreshing once (`supabase.auth.refreshSession()`) on `401` or using fresh session state cleanly.

#### L5. Non-Blocking `warning`/`info` Review Decisions Do Not Carry Over Across Revalidation (Verified)
- **Locations:** `supabase/functions/_shared/analysis_service.ts:340-355`, `supabase/functions/findings/handler.ts`
- **What is wrong:** Each `/revalidate` inserts fresh `verification_findings` rows defaulted to `user_review_status = 'pending'`, resetting prior `acknowledged`/`dismissed` statuses on unchanged `warning`/`info` findings. (Error/critical findings correctly require re-evaluation.)
- **Recommended fix:** Document as expected per-run audit behavior, or optionally carry forward `acknowledged`/`dismissed` only for unchanged `warning`/`info` findings matching identical `(document_id, finding_type)`.

#### L6. Clock-Skew Edge Case on `verification_runs.invalidated_at >= created_at` (Potential Risk)
- **Locations:** `supabase/migrations/202612290004_application_requirements_and_scores.sql:142-144`, `supabase/functions/documents/handler.ts:86`
- **What is wrong:** `invalidated_at` is supplied using Deno isolate `new Date().toISOString()`, while `created_at` can come from Postgres `now()`. Sub-second backward clock skew on an immediate invalidation could violate `invalidated_at >= created_at`.
- **Recommended fix:** Prefer DB-side `now()` via RPC or clamp `invalidated_at` when needed; low likelihood in practice.

#### L7. Dockerless Local Edge Function Runtime Limitation (Verified)
- **Locations:** `supabase/README.md`, `package.json:15` (`functions:serve`)
- **What is wrong:** Local `supabase functions serve` requires Docker Desktop. Without Docker locally, end-to-end HTTP integration against `frontend/.env.local` depends on deploying the functions and `0004` to the linked remote development project `qhhsoqvzfavzzzxxipki`.
- **Recommended fix:** Coordinate remote deployment of `0004` + Edge Functions for live integration testing without Docker.

---

## Local Configuration & Environment Check

Non-mutating inspection confirmed:
- `supabase/functions/.env`: `GEMINI_API_KEY`, `GEMINI_MODEL`, and `ALLOWED_ORIGINS` are all set (values withheld).
- `frontend/.env.local`: `NEXT_PUBLIC_APP_NAME`, `NEXT_PUBLIC_SUPABASE_URL`, and `NEXT_PUBLIC_SUPABASE_ANON_KEY` are all set (values withheld).
- `supabase/config.jsonc`: validated (`schema_version: 1`, `valid: true`, `complete: true`); `auth.site_url`, `additional_redirect_urls`, `otp_length: 8`, and `verify_jwt: false` across all 7 functions are properly configured.
- `supabase/seed.sql`: **missing** (`seed.enabled = true` in `config.jsonc`).

---

## Prioritized Plan for Next Backend Milestone

1. **P0 — Fix Concurrency & State Invalidation Bugs Locally (`backend-dev`):**
   - Fix **H1** in `analysis_service.ts`: propagate `EXTRACTION_IN_PROGRESS` as `409` instead of marking the document failed/unreadable.
   - Fix **H2** & **M2**: serialize concurrent runs per `application_id` and mark superseded runs `is_stale = true` consistently on non-scoped `/analyze`.
   - Fix **H3**: mark prior non-stale `verification_runs` as `is_stale = true` in `POST /templates/confirm` when requirements change.
   - Fix **M1**, **M3**, **M4**, **L1**: strict `status` validation in `templates/confirm`, score all application documents in `/analyze`, guard `processing_status === 'processing'` in `documents/replace` & `DELETE`, and map `UNSUPPORTED_DOCUMENT_MIME_TYPE` to `422` in `requirements/extract`.
   - Add Deno unit tests covering concurrent `/analyze`, in-progress extraction collision, `templates/confirm` stale invalidation, and partial `documentIds`.
2. **P0 — Add Starter Catalog Seed (`supabase/seed.sql`):**
   - Provide idempotent `application_types` and `requirement_templates` seed rows (`ON CONFLICT DO NOTHING`) so `/dashboard` application creation works out of the box.
3. **P1 — Stale Extraction Lock Recovery & Contract Hardening (H4, L2, L3):**
   - Add stale-lock recovery for orphaned `processing_status = 'processing'` documents (e.g., after >180s).
   - Expand `contracts/openapi.yaml` response schemas to match `contracts/types.ts`.
4. **P1 — Remote Migration & Function Deployment (When Approved):**
   - Apply `202612290004_application_requirements_and_scores.sql` to `qhhsoqvzfavzzzxxipki`.
   - Seed starter `application_types` / `requirement_templates`.
   - Deploy `documents`, `requirements`, `templates`, `analyze`, `revalidate`, and `findings` via `--use-api`.
   - Run Phase 3 live integration & RLS/Storage isolation verification against `frontend-dev`.
