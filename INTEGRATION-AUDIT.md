# SUBMITSAFE — Frontend / Backend Integration Audit

**Mode**: Read-only audit (no branches merged, no source files modified, no commits, no pushes, no deployments)  
**Date**: 2026-12-30

## 1. Branch & Merge Status

| Branch / Ref | Commit SHA | Notes |
| --- | --- | --- |
| `merge-base` | `af79db1aa967bfb656656db721dd1035818e31ae` | Common ancestor |
| `backend-dev` / `origin/backend-dev` | `7b065a2` | Frozen backend (`BH-01`–`BH-07`, migrations `0005`–`0011`, `INTEGRATION.md`). Strictly non-`frontend/` files. |
| `origin/frontend-dev` | `d635121` | Latest frontend (`frontend/` only; 64 changed files since `af79db1`). |
| Local uncommitted file | `frontend/src/lib/workspace/migration-security.test.ts` | Pre-existing `+87` line modification (tests migrations `0005`–`0007`). **Preserve untouched.** |

- **Dry-run merge (`git merge-tree --write-tree origin/backend-dev origin/frontend-dev`)**: **EXIT 0 — ZERO textual merge conflicts** (tree `1b1af74ade1f136d5d0542164376fb53a6e9efb8`). The two branches touch completely disjoint directories.
- **Uncommitted local conflict risk**: `frontend/src/lib/workspace/migration-security.test.ts` was **not** modified on `origin/frontend-dev` (`d635121`), so it will not conflict on merge either — decide explicitly whether to keep or commit it on `frontend-dev` / integration branch.

---

## 2. Confirmed Compatible Areas

| Area | Evidence |
| --- | --- |
| **Auth & JWT propagation** | `frontend/src/lib/api/edge-client.ts:215-238` sends `Authorization: Bearer <token>` + `apikey: env.anonKey`, fails closed with `401` if no token, and never sends client-supplied `user_id` or `storagePath`. |
| **Upload size & MIME pre-validation** | `frontend/src/lib/workspace/document-helpers.ts:1-67` matches backend exactly: `50 MiB` bucket cap, `15 MiB` Edge ceiling, allowed types `application/pdf`, `image/jpeg`, `image/png`, `image/webp`, and safe 3-segment `{user_id}/{application_id}/{prefix}-{name}` path builder (`lines 88-100`). |
| **Migration `0009` `documents` `INSERT` & `SELECT` permissions** | `frontend/src/lib/workspace/storage-upload.ts:84-96` inserts strictly `{ application_id, original_filename, storage_path, mime_type, file_size, document_type: "unknown", processing_status: "uploaded" }` (no `user_id`, no lock cols). `frontend/src/lib/workspace/server-queries.ts:200-204, 439-445` never selects `processing_token` or `processing_generation`. Neither file runs direct `UPDATE` or `DELETE` on `public.documents`. |
| **Migration `0008` checklist view-model mapping** | `frontend/src/lib/workspace/checklist-adapter.ts:27-106` already mirrors `verified_official`, `starter_unverified`, `ai_proposed`, `user_confirmed`, `rejected`, `is_mandatory`, `accepted_formats`, `validity_guidance`, `official_source_url`, and `obtain_instructions` accurately. |
| **Durable `deleting` UI guard** | `frontend/src/lib/workspace/security-guards.ts:175-195` recognizes `processing_status === "deleting"`, blocks preview, and disables View/Replace buttons in `smart-document-checklist.tsx`. |
| **Assistant view-model & safety rules** | `frontend/src/lib/workspace/assistant-types.ts:12-123` matches backend `AssistantRequest` / `AssistantResponse` **field-for-field** (including limits `3..1500` chars, `6` history turns, `1000` chars/turn, and `https:` URL filtering). `contextual-assistant.ts:1-94` sends only PII-safe `question` text. |
| **Smart Fix Center review status policy** | `edge-client.ts:23-27, 356-366` matches `PATCH /functions/v1/findings/review` exactly (`pending \| acknowledged \| resolved \| dismissed`, optional `confirmManualResolution`). |
| **HTTP `429` feedback helper** | `frontend/src/lib/workspace/operation-feedback.ts:29-49` already parses `details.retryAfterSeconds` on `429 RATE_LIMITED`. |
| **CORS headers** | Frontend sends `authorization, x-client-info, apikey, content-type`, matching `supabase/functions/_shared/cors.ts:6-9`. |

---

## 3. Incompatibilities, Missing Wiring & Type Mismatches (Exact Files & Lines)

### P0 — Required Before Live End-to-End Integration

#### 1. AI Assistant endpoint is **NOT wired** in the API client or workspace UI
- **Files**:
  - `frontend/src/lib/api/edge-client.ts:264-367` — **missing** `askAssistant()` method calling `POST /functions/v1/assistant`.
  - `frontend/src/components/workspace/application-workspace.tsx:200-226` — mounts both `<AiAssistantPanel>` instances (desktop rail and mobile sheet) **without** `conversation`, `serviceState`, `onSendMessage`, or `onRetry` props.
  - `frontend/src/components/workspace/ai-assistant-panel.tsx:57, 139-148` — defaults `serviceState = "backend_unavailable"`, appends only the user turn locally, and never invokes the backend.
- **Required change**:
  - Add `askAssistant(params: AssistantRequest)` to `createSubmitSafeEdgeClient` in `edge-client.ts` (re-using `AssistantRequest` / `AssistantResponseDto` from `contracts/types.ts` / `assistant-types.ts`).
  - Wire stateful conversation history (last `<= 6` turns, clipped to `1000` chars each), `loading` / `error` / `idle` transitions, `429` retry guidance, and retry action in `application-workspace.tsx` and pass into both `<AiAssistantPanel>` instances.

#### 2. HTTP `202 ANALYSIS_CONTINUATION_REQUIRED` is treated as a **completed `200` run** (BH-05)
- **Files**:
  - `frontend/src/lib/api/edge-client.ts:245-257` — `response.ok` is `true` for HTTP `202`! `callEdgeFunction` blindly casts the `202` partial payload `{ status: "partial", code: "ANALYSIS_CONTINUATION_REQUIRED", retryable: true, remainingDocumentIds, suggestedRetryPayload, ... }` to `AnalyzeApplicationResponse` (`status: "completed"`).
  - `frontend/src/lib/api/edge-client.ts:170-197` — **missing** union type for `AnalyzeContinuationResponse` (`status: "partial"`).
  - `frontend/src/components/workspace/analysis-panel.tsx:117-125` — assumes `analyzeApplication()` and `revalidateApplication()` always completed; calls `onAnalysisComplete()` immediately even on `202`.
  - `frontend/src/components/workspace/smart-document-checklist.tsx` (`edge.analyzeApplication({ applicationId })`) — same assumption; shows `"Verification completed"` toast on `202`!
  - `frontend/src/components/workspace/smart-fix-center.tsx` (`client.revalidateApplication(...)`) — same assumption; clears `pendingRevalidation` and announces success on `202`!
- **Required change**:
  - Type `analyzeApplication` / `revalidateApplication` to return `AnalyzeApplicationResponse | AnalyzeContinuationResponse` (or handle `status === 202` in a shared helper `runAnalysisUntilComplete()`).
  - Retry with `body.suggestedRetryPayload` (respecting `429 Retry-After` and surfacing progress `totalDocuments - remainingDocumentCount / totalDocuments`) until `status: "completed"` (`200`). Never show `"Verification completed"` or clear `pendingRevalidation` on `202`.

---

### P1 — Important Contract & UX Alignment Fixes

#### 3. Migration `0008` checklist metadata is **intentionally omitted** from live queries and DTOs
- **Files**:
  - `frontend/src/lib/workspace/server-queries.ts:130-136, 430-437` — `requirement_templates` `.select(...)` omits `is_mandatory, accepted_formats, validity_guidance, official_source_url, obtain_instructions, provenance_status`.
  - `frontend/src/lib/workspace/server-queries.ts:514-521` — `application_requirements` `.select(...)` omits the same 6 columns.
  - `frontend/src/lib/api/edge-client.ts:48-62, 87-100` — `ApplicationRequirementDto` and `GetTemplatesResponse["systemTemplates"]` omit those 6 fields.
  - `frontend/src/lib/api/edge-client.ts:103-110` — `ConfirmRequirementsEditInput` omits `isMandatory?`, `acceptedFormats?`, `validityGuidance?`, `obtainInstructions?`.
  - `frontend/src/components/workspace/requirements-panel.tsx:135-145` — `confirmRequirements()` sends only `{ id, title, requiredDocumentType, status }`.
- **Impact**: Once `0008` is deployed (it **already is** on remote `qhhsoqvzfavzzzxxipki`!), the checklist UI falls back to blank `obtainInstructions`, `mandatoryStatus: "unspecified"`, and no `acceptedFormats` / `validityGuidance` / `officialSourceUrl`.
- **Required change**: Add all 6 `0008` columns to both `.select(...)` statements in `server-queries.ts` and update `ApplicationRequirementDto`, `GetTemplatesResponse`, and `ConfirmRequirementsEditInput` in `edge-client.ts`.

#### 4. Missing `0010` / `BH-06` / `BH-02` error code handling in `formatRevalidationError()` and `documents-panel.tsx`
- **Files**:
  - `frontend/src/lib/workspace/readiness-helpers.ts:303-367` — **missing** explicit switch cases for:
    - `DOCUMENT_DELETING` (`409`, retryable)
    - `DELETION_IN_PROGRESS` (`409`, retryable)
    - `DELETION_LOCK_LOST` (`409`, retryable)
    - `STORAGE_CLEANUP_PENDING` (`503`, retryable — doc stays locked in `deleting` for up to 180s)
    - `STORAGE_CLEANUP_FAILED` (`503` — definitive Storage error; doc stays in `deleting`, safe to retry `DELETE`)
    - `RATE_LIMITED` (`429` — currently falls to generic `default` with `retryable: false` because `429 < 500 && 429 !== 409`!)
    - `RATE_LIMIT_UNAVAILABLE` (`503`, retryable)
    - `UNSUPPORTED_MEDIA_TYPE` (`415`, BH-06 spoofed file signature — non-retryable, prompt re-upload)
  - `frontend/src/components/workspace/documents-panel.tsx` — `handleDelete`, `handleReplace`, and `classify/extract` render raw `err.message` instead of reusing `formatRevalidationError()` / `operation-feedback.ts`, and do **not** disable Classify / Extract / Delete / Replace buttons when `doc.processing_status === "deleting"` (unlike `smart-document-checklist.tsx`). Note: **Delete retry** SHOULD remain enabled when a doc is stuck in `deleting` after a `503 STORAGE_CLEANUP_FAILED` or expired `STORAGE_CLEANUP_PENDING` lease so the user can recover it!
  - `frontend/src/lib/workspace/operation-feedback.ts:61-134` — **missing** cases for `DELETION_IN_PROGRESS`, `DELETION_LOCK_LOST`, `STORAGE_CLEANUP_PENDING`, `STORAGE_CLEANUP_FAILED`, `RATE_LIMIT_UNAVAILABLE`, and `415 UNSUPPORTED_MEDIA_TYPE`.

#### 5. Minor TypeScript DTO & Contract Drift
- `frontend/src/lib/api/edge-client.ts:112-117` — `ConfirmRequirementsResponse` is missing `invalidatedRunCount: number` (returned by `supabase/functions/templates/handler.ts:625`).
- `frontend/src/lib/api/edge-client.ts:137` — `processingStatus` is typed as `string` rather than `DocumentProcessingStatus` (missing explicit `"deleting"` union member).
- `frontend/src/lib/api/edge-client.ts:194-197` — `RevalidateApplicationResponse.invalidationReason` is `string`, which is fine (`documents/handler` & `revalidate/handler` default to `"manual"`), though `revalidateApplication` accepts only `"document_replaced" | "template_updated" | "manual"` while backend accepts any string.
- `frontend/src/lib/workspace/server-queries.ts:39-49` — `SystemRequirementSummary` omits the 6 `0008` fields (`is_mandatory`, `accepted_formats`, `validity_guidance`, `official_source_url`, `obtain_instructions`, `provenance_status`).
- `frontend/src/lib/workspace/server-queries.ts:200-204` — Dashboard `document_count` counts documents with `processing_status === 'deleting'` as uploaded documents. Filter or label them cleanly if desired.
- `frontend/src/components/workspace/requirements-panel.tsx:118` and `readiness-helpers.ts:375` — error messages still mention `"migration 0004"` (and line 285 comments reference old backend commit `7169dc5`).
- `frontend/src/lib/workspace/readiness-helpers.ts:347` — checks `case "UNCONFIRMED_REQUIREMENTS_PENDING":`, **BUG**: backend actually returns error code **`"UNCONFIRMED_REQUIREMENTS"`** (`supabase/functions/analyze/handler.ts:242` and `revalidate/handler.ts:227`)! That case currently never matches.

---

### P2 — Operational & Deployment Checks

- **Remote `ALLOWED_ORIGINS`**: When deploying the frontend to Vercel, add the exact Vercel production origin (`https://...vercel.app`) to Supabase Edge Function secret `ALLOWED_ORIGINS` (authenticated endpoints never emit `*`).
- **Missing `Retry-After` exposure**: `supabase/functions/_shared/cors.ts:6-9` sets `Access-Control-Allow-Headers` and `Access-Control-Allow-Methods`, **not** `Access-Control-Expose-Headers: Retry-After`. In browsers, `response.headers.get("Retry-After")` will return `null` on cross-origin `429` responses — frontend should read `error.details.retryAfterSeconds` from the JSON body (which `operation-feedback.ts:29-37` already does!).
- **Unused migration probe**: `server-queries.ts:514-568` probes for missing `0004` gracefully; safe to keep, though `0004`–`0008` are already applied remotely.
- **No frontend `supabase.functions.invoke()` inconsistency**: `edge-client.ts` uses direct `fetch()` with `Authorization: Bearer <token>` and `apikey` — fully compatible with our handlers.

---

## 4. Recommended Integration Order

1. **Create integration branch or merge `backend-dev` → `frontend-dev`** (zero textual conflicts confirmed by `git merge-tree`; keep local `migration-security.test.ts` preserved).
2. **Roll out remote Supabase backend** (when approved):
   - Apply pending migrations `0009`, `0010`, `0011` (`supabase db push --remote=qhhsoqvzfavzzzxxipki`).
   - Immediately deploy all 6 updated Edge Functions back-to-back (`documents`, `requirements`, `assistant`, `analyze`, `revalidate`, `findings`).
3. **Update shared frontend client & queries** (minimal focused PR):
   - `frontend/src/lib/api/edge-client.ts`: add `askAssistant()`, `AnalyzeContinuationResponse`, `0008` DTO fields, `invalidatedRunCount`, and `DocumentProcessingStatus`.
   - `frontend/src/lib/workspace/server-queries.ts`: add the 6 `0008` columns to `.select(...)` statements.
4. **Fix error mapping & P0 UI wiring**:
   - `readiness-helpers.ts`: fix `UNCONFIRMED_REQUIREMENTS` typo + add `429`, `415`, `DOCUMENT_DELETING`, `DELETION_IN_PROGRESS`, `DELETION_LOCK_LOST`, `STORAGE_CLEANUP_PENDING`, `STORAGE_CLEANUP_FAILED`, `RATE_LIMIT_UNAVAILABLE`.
   - `operation-feedback.ts`: add matching toast mappings.
   - `application-workspace.tsx`: wire live `AiAssistantPanel` state + `askAssistant()`.
   - `analysis-panel.tsx`, `smart-document-checklist.tsx`, `smart-fix-center.tsx`: handle HTTP `202 ANALYSIS_CONTINUATION_REQUIRED` loop with progress and retry using `suggestedRetryPayload`.
   - `documents-panel.tsx`: disable Classify/Extract/Replace while `deleting`, keep retryable `DELETE` available, and surface mapped error messages.
5. **Run E2E verification before demo** (test matrix below).

---

## 5. Recommended Integration Test Matrix

1. **Auth & CORS**: Unauthenticated call returns `401`; cross-origin Vercel/localhost preflight returns `204` with exact origin (never `*`).
2. **Upload & BH-06**: Valid PDF/JPEG/PNG/WebP succeeds (`documents` row inserted under `0009`); file > `15 MiB` blocked in UI; HTML renamed to `.pdf` returns `415 UNSUPPORTED_MEDIA_TYPE` before Gemini.
3. **Smart Checklist (`0008`)**: Proposed requirements display `is_mandatory`, `accepted_formats`, `validity_guidance`, `obtain_instructions`, `provenance_status`; starter templates stay unverified and never affect readiness scores.
4. **Multi-Doc `202` → `200` (BH-05)**: Upload 3 unextracted docs → `/analyze` returns `202 ANALYSIS_CONTINUATION_REQUIRED` (`processedCount: 2, remainingDocumentCount: 1`), UI loops automatically with `suggestedRetryPayload`, second call returns `200` (`reusedExtractions: 2, reprocessedDocuments: 1`).
5. **AI Assistant**: Ask a question with confirmed + starter rules + a prompt-injection turn in `conversationHistory` → renders separated `confirmedFacts`, `unverifiedStarterGuidance`, `aiSuggestions`, `cannotVerify`, and allowlisted `citedUrls`.
6. **Delete & Replace (`0009`/`0010`/BH-03)**: Direct browser `supabase.from("documents").delete()` fails with permission denied; Edge `DELETE` works; `DELETE`/`replace` during active `/analyze` returns `409 ANALYSIS_IN_PROGRESS`; simulated `deleting` doc disables Extract/Replace and allows retry `DELETE`.
7. **Smart Fix Center (BH-07)**: Two docs with `expired_document`; revalidating fixes doc A only → doc A clears (`200`), doc B stays blocked (`422 REVALIDATION_REQUIRED`).
8. **Rate Limiting (BH-02)**: 11th extract call within 60s returns `429 RATE_LIMITED` with `details.retryAfterSeconds`; UI displays wait time without hammering the server.
