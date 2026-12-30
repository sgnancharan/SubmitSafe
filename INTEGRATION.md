# SUBMITSAFE — Frontend / Backend Integration Guide

Practical contract for integrating the Next.js frontend (`frontend/`) with the frozen SUBMITSAFE Supabase Edge Functions backend (`supabase/functions/`).

All fields, routes, status codes, error codes, and limits below match the actual backend handlers and migrations (`0001`–`0011`).

---

## 1. Environment Variables & Configuration

### Frontend (`frontend/.env.local` — browser-safe only)

```env
NEXT_PUBLIC_APP_NAME=SUBMITSAFE
NEXT_PUBLIC_SUPABASE_URL=https://your-project-ref.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=your-supabase-anon-or-publishable-key
```

> Never expose `SUPABASE_SERVICE_ROLE_KEY`, `GEMINI_API_KEY`, or `GEMINI_MODEL` in `frontend/` or any `NEXT_PUBLIC_*` variable.

### Edge Functions (`supabase/functions/.env` / Supabase Secrets — server-only)

```env
ALLOWED_ORIGINS=http://localhost:3000,http://127.0.0.1:3000
GEMINI_API_KEY=your-google-gemini-api-key
GEMINI_MODEL=gemini-3.5-flash-lite
```

`SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY` are injected automatically by the Supabase Edge Runtime.

### Base URL & CORS

- **Base URL**: `${NEXT_PUBLIC_SUPABASE_URL}/functions/v1`
- **Public CORS (`*`)**: `GET /health` only.
- **Authenticated CORS**: Reflects only origins listed in `ALLOWED_ORIGINS` (defaults to `https://submitsafe.coded.in.net`, `https://submitsafe-sgnancharans-projects.vercel.app`, `http://localhost:3000`, `http://127.0.0.1:3000` when unset). Always keep the exact production custom domain and Vercel alias in `ALLOWED_ORIGINS`.
- **Allowed Headers**: `authorization, x-client-info, apikey, content-type`
- **Allowed Methods**: `GET, POST, PUT, PATCH, DELETE, OPTIONS`

---

## 2. Authentication

All endpoints **except** `GET /health` require a valid Supabase Auth JWT:

```http
Authorization: Bearer <session.access_token>
Content-Type: application/json
```

- Obtain the token via `supabase.auth.getSession()` / verified server session (`createClient().auth.getUser()`).
- **Never** send `user_id`, `userId`, `storagePath`, `newStoragePath`, `storage_path`, `lockToken`, or `lock_token` in request bodies — handlers reject them with `400 FORBIDDEN_FIELD`.
- User identity is always derived server-side from the verified JWT.

---

## 3. Standard Error Response Structure

All non-2xx errors (except `202` continuation) return:

```ts
export interface ApiErrorResponse {
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
  timestamp: string; // ISO-8601
}
```

### Key Cross-Cutting Error Codes

| HTTP | Code | Meaning / Frontend Action |
| --- | --- | --- |
| `400` | `FORBIDDEN_FIELD` | Remove client-supplied `user_id`, `storagePath`, or `lockToken`. |
| `400` | `APPLICATION_MISMATCH` | Both documents in `replace` must share the same `applicationId`. |
| `400` | `PARTIAL_ANALYSIS_NOT_SUPPORTED` | Omit `documentIds` or pass every document ID in the application. |
| `401` | `UNAUTHORIZED` | Missing/expired JWT — redirect to `/login` or refresh session. |
| `404` | `NOT_FOUND` | Resource missing or owned by another user. |
| `405` | `METHOD_NOT_ALLOWED` | Use the documented HTTP method. |
| `409` | `ANALYSIS_IN_PROGRESS` | `{ retryable: true, lockExpiresAt? }` — wait and retry. |
| `409` | `ANALYSIS_LOCK_LOST` | `{ retryable: true }` — lease expired/reclaimed; retry. |
| `409` | `EXTRACTION_IN_PROGRESS` | `{ retryable: true }` — doc is currently extracting; retry shortly. |
| `409` | `EXTRACTION_LOCK_LOST` | `{ retryable: true }` — extraction lease reclaimed; retry. |
| `409` | `DOCUMENT_DELETING` | `{ retryable: true }` — doc is permanently pending deletion; cannot be classified, extracted, analyzed, or used as `newDocumentId`. |
| `409` | `DELETION_IN_PROGRESS` | `{ retryable: true }` — another `DELETE`/`replace` holds the deletion lease. |
| `409` | `DELETION_LOCK_LOST` | `{ retryable: true }` — deletion lease lost; retry `DELETE`. |
| `415` | `UNSUPPORTED_MEDIA_TYPE` | File signature (magic bytes) failed PDF/JPEG/PNG/WebP check (BH-06). Show format error and prompt re-upload. |
| `422` | `UNSUPPORTED_MEDIA_TYPE` | Declared MIME type is not in supported list. |
| `422` | `FILE_TOO_LARGE` | File exceeds the `15 MiB` Edge processing ceiling. |
| `422` | `UNCONFIRMED_REQUIREMENTS` | Proposed requirements exist — confirm via `/templates/confirm` first. |
| `422` | `NO_CONFIRMED_REQUIREMENTS` | Zero confirmed requirements or `verified_official` templates exist. |
| `422` | `REVALIDATION_REQUIRED` | Cannot manually resolve `error`/`critical` findings without a passing newer run. |
| `422` | `CONFIRMATION_REQUIRED` | Resolving un-revalidated `warning`/`info` findings requires `confirmManualResolution: true`. |
| `429` | `RATE_LIMITED` | Includes `Retry-After: <seconds>` header and `details: { retryable: true, retryAfterSeconds, bucket }`. Wait `Retry-After` seconds before retrying. |
| `503` | `RATE_LIMIT_UNAVAILABLE` | `{ retryable: true }` — limiter failed closed; retry shortly. |
| `503` | `STORAGE_CLEANUP_PENDING` | `{ retryable: true, invalidatedRunIds, newDocumentId? }` — Storage `DELETE` timed out ambiguously; doc stays locked in `deleting` until lease expires, then retry `DELETE`. |
| `503` | `STORAGE_CLEANUP_FAILED` | `{ invalidatedRunIds, newDocumentId? }` — definitive Storage error; doc stays in `deleting` with lease cleared for immediate `DELETE` retry. |

### Rate Limits (BH-02)

Enforced per authenticated user on Gemini-backed routes only (`DELETE` and `replace` are **never** rate-limited; multi-doc `/analyze` and `/revalidate` charge **1 request** per HTTP call):

- `gemini_user_min`: **20 req / 60s** (all Gemini endpoints)
- `gemini_user_day`: **200 req / 86400s** (all Gemini endpoints)
- `gemini_assistant`: **15 req / 60s** (`POST /assistant`)
- `gemini_extract`: **10 req / 60s** (`/documents/classify`, `/documents/extract`, `/requirements/extract`, `/analyze`, `/revalidate`)

---

## 4. Complete Edge Function Endpoints

| Route | Method | Auth | Rate Bucket | Purpose |
| --- | --- | --- | --- | --- |
| `/health` | `GET` | Public | None | Liveness probe |
| `/templates` | `GET` | JWT | None | List system catalogs & optional `?applicationId=` user requirements |
| `/templates/confirm` | `POST` | JWT | None | Edit, confirm, or reject proposed `application_requirements` |
| `/requirements/extract` | `POST` | JWT | `gemini_extract` | Extract `proposed` requirements from text or owned PDF |
| `/documents/classify` | `POST` | JWT | `gemini_extract` | Classify document type & legibility (no `extraction_results` write) |
| `/documents/extract` | `POST` | JWT | `gemini_extract` | Classify + extract structured fields + persist `extraction_results` |
| `/documents/replace` | `POST` | JWT | None | Replace `oldDocumentId` with pre-uploaded `newDocumentId` |
| `/documents/:id` | `DELETE` | JWT | None | Durable `deleting` lifecycle + Storage & DB removal |
| `/analyze` | `POST` | JWT | `gemini_extract` | Bounded multi-doc extraction + deterministic scoring |
| `/revalidate` | `POST` | JWT | `gemini_extract` | Reuse unchanged extractions, reprocess invalidated docs, preserve history |
| `/findings/review` | `PATCH` | JWT | None | Smart Fix Center `user_review_status` transition |
| `/assistant` | `POST` | JWT | `gemini_assistant` | Grounded student readiness assistant |

---

## 5. Endpoint Contracts & Flows

### A. Health Probe — `GET /health`

Response `200` (`Cache-Control: no-store`):

```json
{
  "status": "ok",
  "service": "submitsafe-edge",
  "function": "health",
  "version": "0.1.0",
  "timestamp": "2026-12-30T07:00:00.000Z"
}
```

---

### B. Document Upload Flow (Direct Storage + RLS Metadata)

**Private Storage Bucket**: `application-documents` (`public = false`)
- **Bucket upload limit**: `50 MiB` (`52428800` bytes)
- **Edge processing limit**: `15 MiB` (`15728800` bytes) — enforce `15 MiB` in UI
- **Allowed MIME types**: `application/pdf`, `image/jpeg`, `image/png`, `image/webp`
- **Actual file signature verification (BH-06)**: Backend checks the first ≤12 bytes (`%PDF-`, JPEG `FF D8 FF`, PNG `89 50 4E 47 0D 0A 1A 0A`, WebP `RIFF....WEBP`) before calling Gemini. Spoofed files return `415 UNSUPPORTED_MEDIA_TYPE`.
- **Canonical object path**: `{user_id}/{application_id}/{filename}` (3 segments, no `..`).

**Steps**:
1. Upload directly with the user's Supabase client: `supabase.storage.from("application-documents").upload(storagePath, file, { contentType: file.type, upsert: false })`.
2. Register metadata via RLS `INSERT` on `public.documents` (**only** safe initial columns permitted by migration `0009`):
   - `application_id`, `original_filename`, `storage_path`, `mime_type`, `file_size`, `document_type: "unknown"`, `processing_status: "uploaded"`
   - `user_id` defaults to `auth.uid()`.
   - `processing_token` and `processing_generation` are hidden from client `SELECT`.
   - Direct client `UPDATE` and `DELETE` on `public.documents` are **revoked** (use Edge Functions below).
3. If metadata `INSERT` fails, remove the uploaded Storage object as best-effort cleanup.

*(Existing reference implementation: `frontend/src/lib/workspace/storage-upload.ts`.)*

---

### C. Document Classification & Extraction

#### `POST /documents/classify` and `POST /documents/extract`

Request:
```json
{ "documentId": "<uuid>" }
```

Response `200`:
```json
{
  "documentId": "<uuid>",
  "applicationId": "<uuid>",
  "documentType": "passport",
  "confidence": 0.96,
  "quality": {
    "status": "ok",
    "issues": []
  },
  "processingStatus": "extracted",
  // Present only on /documents/extract:
  "extractionResultId": "<uuid>",
  "extractionModel": "gemini-3.5-flash-lite",
  "extractedFields": { "applicantName": "...", "expiryDate": "2030-05-01" }
}
```

#### `POST /documents/replace`

Upload the replacement file + insert its `public.documents` row **first**, then call:

```json
{ "oldDocumentId": "<uuid>", "newDocumentId": "<uuid>" }
```

Response `200`:
```json
{
  "replacedDocumentId": "<old-uuid>",
  "newDocumentId": "<new-uuid>",
  "applicationId": "<uuid>",
  "invalidatedRunIds": ["<run-uuid>"],
  "oldStorageCleanupStatus": "deleted" // | "already_missing"
}
```

- Both documents must be owned by the caller and belong to the same application.
- Acquires `application_analysis_locks` **then** `begin_document_deletion_fenced` (BH-03). Returns `409 ANALYSIS_IN_PROGRESS` if `/analyze` or `/revalidate` is active.
- If `newDocumentId` is in `deleting` state, returns `409 DOCUMENT_DELETING`.

#### `DELETE /documents/:id`

No body. Response `200`:
```json
{
  "deletedDocumentId": "<uuid>",
  "applicationId": "<uuid>",
  "invalidatedRunIds": ["<run-uuid>"],
  "storageCleanupStatus": "deleted" // | "already_missing"
}
```

- Once a document enters `deleting`, it can **never** be extracted again.
- On `503 STORAGE_CLEANUP_PENDING` (ambiguous timeout), the lease remains held for up to 180s; retry `DELETE` afterward (idempotent).
- On `503 STORAGE_CLEANUP_FAILED` (definitive error), the lease is cleared immediately for safe retry.

---

### D. Smart Checklist & Requirements

#### `GET /templates` or `GET /templates?applicationId=<uuid>`

Response `200`:
```json
{
  "systemTypes": [ /* ApplicationTypeRecord[] */ ],
  "systemTemplates": [ /* RequirementTemplateRecord[] */ ],
  "applicationRequirements": [ /* ApplicationRequirementRecord[] (empty if no applicationId) */ ]
}
```

> **Important provenance rule**: `starter_unverified` system templates are **unverified guidance only**. They never enter deterministic scoring or count as confirmed requirements.

#### `POST /requirements/extract`

Request (text OR owned document — never both required):
```json
{
  "applicationId": "<uuid>",
  "sourceType": "text",
  "guidelineText": "... 20..50000 chars ..."
}
```
or:
```json
{
  "applicationId": "<uuid>",
  "sourceType": "document",
  "documentId": "<uuid>"
}
```

Response `200`:
```json
{
  "applicationId": "<uuid>",
  "status": "proposed",
  "requiresUserConfirmation": true,
  "extractionModel": "gemini-3.5-flash-lite",
  "extractedRequirements": [ /* ApplicationRequirementRecord[] */ ],
  "disclaimer": "Extracted requirements are proposed drafts from untrusted input and must be reviewed and confirmed before verification."
}
```

- Already `confirmed` requirement codes are never overwritten back to `proposed`.
- `official_source_url` is literally verified against `guidelineText` and forced `null` for binary document uploads.

#### `POST /templates/confirm`

Request (up to 50 items per call; `status` must be explicitly `"confirmed"` or `"rejected"`):
```json
{
  "applicationId": "<uuid>",
  "requirements": [
    {
      "id": "<requirement-uuid>",
      "status": "confirmed",
      "title": "Valid Passport",
      "description": "...",
      "requiredDocumentType": "passport",
      "isMandatory": true,
      "acceptedFormats": ["application/pdf", "image/jpeg", "image/png"],
      "validityGuidance": "Must be valid for 6+ months",
      "obtainInstructions": "...",
      "validationRules": {
        "mustBeUnexpired": true,
        "requireNameMatch": true,
        "maxAgeDays": 180
      }
    }
  ]
}
```

Response `200`:
```json
{
  "applicationId": "<uuid>",
  "confirmedCount": 1,
  "rejectedCount": 0,
  "invalidatedRunCount": 1,
  "requirements": [ /* ApplicationRequirementRecord[] */ ]
}
```

- Invalid `status` returns `400 INVALID_REQUIREMENT_STATUS`.
- Empty/unsupported `acceptedFormats` returns `400 INVALID_ACCEPTED_FORMATS`.
- Confirmed rule edits invalidate prior verification runs (`is_stale = true`); no-op edits do not.
- Client edits cannot promote rows to `verified_official`.

---

### E. Analyze & Revalidate (with HTTP `202` Continuation — BH-05)

#### `POST /analyze`

Request:
```json
{
  "applicationId": "<uuid>",
  "documentIds": ["<uuid>"], // OPTIONAL: omit or pass ALL application document IDs
  "forceReextract": false   // OPTIONAL boolean
}
```

#### `POST /revalidate`

Request:
```json
{
  "applicationId": "<uuid>",
  "invalidationReason": "document_replaced" // OPTIONAL string, defaults to "manual"
}
```

#### Response `200` (Completed Full Analysis)

```json
{
  "verificationRunId": "<uuid>",
  "applicationId": "<uuid>",
  "status": "completed",
  "overallReadiness": "ready", // pending | ready | needs_attention | incomplete | not_ready
  "readinessScore": {
    "total": 90,
    "max": 100,
    "components": [
      { "key": "completeness", "label": "...", "score": 40, "maxScore": 40, "details": "..." },
      { "key": "validity", "label": "...", "score": 30, "maxScore": 30, "details": "..." },
      { "key": "consistency", "label": "...", "score": 20, "maxScore": 30, "details": "..." }
    ]
  },
  "summary": "Score 90/100 (ready): ...",
  "disclaimer": "Informational readiness check only; SUBMITSAFE does not guarantee official acceptance or legal validity.",
  "findings": [ /* VerificationFindingRecord[] */ ],
  "documentStatuses": [
    {
      "documentId": "<uuid>",
      "documentType": "passport",
      "processingStatus": "extracted",
      "extractionStatus": "succeeded"
    }
  ],
  "reusedExtractions": 2,
  "reprocessedDocuments": 1,
  "invalidatedRunCount": 1,
  "invalidationReason": "document_replaced" // present on /revalidate only
}
```

#### Response `202` (Bounded Partial Progress — Continuation Required)

When an application has multiple unextracted documents (default cap: **2 extractions per call** or **95s budget**), completed per-document extractions are saved and the **prior valid verification run is untouched**:

```json
{
  "status": "partial",
  "code": "ANALYSIS_CONTINUATION_REQUIRED",
  "retryable": true,
  "applicationId": "<uuid>",
  "processedCount": 2,
  "reusedCount": 0,
  "remainingDocumentCount": 1,
  "remainingDocumentIds": ["<uuid>"],
  "totalDocuments": 3,
  "suggestedRetryPayload": {
    "applicationId": "<uuid>",
    "forceReextract": false
  },
  "message": "Partial extraction progress was saved without altering the current verification run. Retry analysis to finish remaining documents."
}
```

**Frontend retry loop pattern**:
```ts
while (true) {
  const res = await fetch(`${EDGE_BASE}/analyze`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const body = await res.json();
  if (res.status === 202 && body.code === "ANALYSIS_CONTINUATION_REQUIRED") {
    payload = body.suggestedRetryPayload;
    onProgress?.(body.totalDocuments - body.remainingDocumentCount, body.totalDocuments);
    continue; // note: each call counts as 1 gemini_extract request (limit: 10/min)
  }
  if (!res.ok) throw body;
  return body; // 200 completed
}
```

---

### F. Smart Fix Center — `PATCH /findings/review`

Request:
```json
{
  "findingId": "<uuid>",
  "userReviewStatus": "acknowledged", // pending | acknowledged | resolved | dismissed
  "confirmManualResolution": true     // required ONLY to manually resolve warning/info
}
```

Response `200`:
```json
{ "finding": { /* VerificationFindingRecord */ } }
```

**Clearance rules (BH-07)**:
- `acknowledged` is distinct from `resolved`.
- `error` and `critical` findings **cannot** be manually resolved (`422 REVALIDATION_REQUIRED`) unless cleared in a newer completed non-stale verification run matching **both** `finding_type` AND `document_id` (or `document_id IS NULL` for application-level findings).
- Document A's finding cannot be cleared merely because Document B passed or still failed with the same `finding_type`.

---

### G. Grounded Student Assistant — `POST /assistant`

Request:
```json
{
  "applicationId": "<uuid>",
  "question": "Which documents do I still need?", // 3..1500 chars
  "conversationHistory": [                      // optional; max last 6 turns, 1000 chars each
    { "role": "user", "content": "..." },
    { "role": "assistant", "content": "..." }
  ]
}
```

Response `200`:
```json
{
  "applicationId": "<uuid>",
  "model": "gemini-3.5-flash-lite",
  "answer": "...",
  "confirmedFacts": ["..."],
  "verifiedOfficialGuidance": ["..."],
  "unverifiedStarterGuidance": ["..."],
  "aiSuggestions": ["..."],
  "cannotVerify": ["..."],
  "citedUrls": ["https://..."],
  "contextSummary": {
    "confirmedRequirementCount": 3,
    "proposedRequirementCount": 1,
    "verifiedOfficialTemplateCount": 0,
    "starterUnverifiedTemplateCount": 2,
    "uploadedDocumentCount": 2,
    "hasActiveVerificationRun": true
  },
  "disclaimer": "Only confirmed application requirements, uploaded document statuses, and verification findings are confirmed facts. Starter templates and AI suggestions are unverified guidance."
}
```

**UI display guidance**:
- Render `confirmedFacts`, `verifiedOfficialGuidance`, `unverifiedStarterGuidance`, `aiSuggestions`, and `cannotVerify` distinctly — never merge `unverifiedStarterGuidance` or `aiSuggestions` under a "Required" badge.
- `citedUrls` are strictly allowlisted from verified/confirmed DB records; unverified URLs in prose are scrubbed server-side.
- `conversationHistory` is treated as untrusted context; authoritative DB state is reloaded on every call (without PII `extracted_data` or `profiles`).

---

## 6. Canonical TypeScript Types & Enums

Source of truth: [`contracts/types.ts`](contracts/types.ts)

```ts
export type ApplicationStatus =
  | "draft" | "collecting_documents" | "verifying"
  | "ready" | "needs_attention" | "archived";

export type DocumentProcessingStatus =
  | "pending_upload" | "uploaded" | "processing"
  | "extracted" | "failed" | "deleting";

export type ExtractionStatus = "pending" | "processing" | "succeeded" | "failed";

export type VerificationRunStatus = "queued" | "running" | "completed" | "failed";

export type OverallReadiness =
  | "pending" | "ready" | "needs_attention" | "incomplete" | "not_ready";

export type FindingType =
  | "missing_document" | "expired_document" | "name_mismatch"
  | "date_inconsistency" | "unreadable_document"
  | "incomplete_information" | "requirement_not_met" | "other";

export type FindingSeverity = "info" | "warning" | "error" | "critical";

export type UserReviewStatus = "pending" | "acknowledged" | "resolved" | "dismissed";

export type ApplicationRequirementStatus = "proposed" | "confirmed" | "rejected";

export type TemplateProvenanceStatus = "verified_official" | "starter_unverified";

export type ApplicationRequirementProvenanceStatus =
  | "ai_proposed" | "user_confirmed" | "verified_official" | "rejected";

export type SupportedDocumentMimeType =
  | "application/pdf" | "image/jpeg" | "image/png" | "image/webp";
```

---

## 7. Direct PostgREST Access Matrix (RLS)

| Table | Authenticated PostgREST Access | Write Path |
| --- | --- | --- |
| `profiles` | `SELECT`, `INSERT`, `UPDATE` (own) | Supabase client |
| `application_types` | `SELECT` only | Admin/seed only |
| `requirement_templates` | `SELECT` only | Admin/seed only |
| `applications` | `SELECT`, `INSERT`, `UPDATE`, `DELETE` (own) | Supabase client |
| `documents` | `SELECT` (no lock cols), restricted `INSERT` (`uploaded`/`unknown` only) | `DELETE`/lifecycle via Edge Functions (`0009`/`0010`) |
| `application_requirements` | `SELECT` only (own) | Edge Functions (`/requirements/extract`, `/templates/confirm`) |
| `extraction_results` | `SELECT` only (own) | Edge Functions only |
| `verification_runs` | `SELECT` only (own) | Edge Functions only |
| `verification_findings` | `SELECT` only (own) | Edge Functions (`/findings/review`, `/analyze`, `/revalidate`) |
| `application_analysis_locks` | None | Internal `service_role` RPCs |
| `gemini_rate_limits` | None | Internal `service_role` RPC |

---

## 8. Rollout Note

Before live frontend integration testing against `qhhsoqvzfavzzzxxipki`, apply pending migrations `0009`–`0011` and immediately redeploy all 6 Edge Functions (`documents`, `requirements`, `assistant`, `analyze`, `revalidate`, `findings`) back-to-back.
