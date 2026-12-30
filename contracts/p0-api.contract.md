# SUBMITSAFE P0 Edge Functions API Contract

All P0 endpoints below require an authenticated Supabase Auth `Authorization: Bearer <JWT>` header, enforce strict `ALLOWED_ORIGINS` CORS, derive `userId` strictly from the verified JWT, and return `ApiErrorResponse` on errors.

## Endpoints

| Endpoint | Method | Purpose |
| --- | --- | --- |
| `/functions/v1/templates` | `GET` | List active system catalogs and user `application_requirements` (`?applicationId=`) |
| `/functions/v1/templates/confirm` | `POST` | Review, edit, confirm, or reject proposed `application_requirements` (invalidates prior runs when confirmed rules change) |
| `/functions/v1/requirements/extract` | `POST` | Extract candidate requirements from untrusted text or owned PDF as `status: "proposed"` |
| `/functions/v1/documents/classify` | `POST` | Classify an owned uploaded document and assess legibility/quality |
| `/functions/v1/documents/extract` | `POST` | Classify, extract structured fields, and persist `extraction_results` |
| `/functions/v1/documents/replace` | `POST` | Replace `oldDocumentId` with pre-uploaded `newDocumentId`, invalidate runs, clean up old Storage + DB row |
| `/functions/v1/documents/:id` | `DELETE` | Invalidate runs and idempotently delete Storage object then DB row |
| `/functions/v1/analyze` | `POST` | Run extraction (only missing/stale) + deterministic verification + readiness scoring; marks prior runs stale on success |
| `/functions/v1/revalidate` | `POST` | Reuse unchanged extractions, reprocess invalidated docs, mark prior runs stale, persist new run |
| `/functions/v1/findings/review` | `PATCH` | Smart Fix Center review transition on `user_review_status` |
| `/functions/v1/assistant` | `POST` | Student-facing grounded assistant returning separated confirmed facts, official guidance, starter guidance, suggestions, and unverifiable gaps |

## Security & Smart Fix Rules

1. **No client `user_id` or `storage_path`:** Requests containing `user_id`, `userId`, `storagePath`, `newStoragePath`, or `storage_path` are rejected with `400 FORBIDDEN_FIELD`.
2. **Untrusted guidelines & Edge-only requirement writes:** `application_requirements` grants `SELECT`-only to `authenticated` users via PostgREST. `/requirements/extract` writes only `status: "proposed"` (`provenance_status: "ai_proposed"`, smart checklist metadata with non-empty `accepted_formats`, and URLs independently verified against `guidelineText` — forced `null` for binary uploads) via `service_role` after RLS ownership verification (never `requirement_templates` and never overwriting `confirmed` codes), and `/templates/confirm` validates explicit `confirmed`/`rejected` status values and non-empty supported `acceptedFormats` (`400 INVALID_REQUIREMENT_STATUS` / `INVALID_ACCEPTED_FORMATS`) and performs mutations via `service_role` after RLS ownership checks, marking prior `verification_runs` stale only when confirmed rules change (and never promoting rows to `verified_official`). `/analyze` and `/revalidate` ignore `proposed`/`rejected` rules and `starter_unverified` system templates (evaluating only user-confirmed `application_requirements` and `verified_official` templates with `official_source_url` + `source_verified_at`), enforce `isMandatory` and `acceptedFormats` deterministically, fail closed (`422`) when zero authoritative rules exist, acquire an atomic lease lock per `applicationId` via `service_role` RPCs (`409 ANALYSIS_IN_PROGRESS` with `{ retryable: true, lockExpiresAt }` when another run holds the lock; `409 EXTRACTION_IN_PROGRESS` if an unextracted document is currently extracting), and `/analyze` rejects empty, partial, or cross-application `documentIds` with `400`.
3. **Deterministic scoring:** Fixed weights (`completeness: 40`, `validity: 30`, `consistency: 30`) evaluated purely in TypeScript (`_shared/scoring.ts`).
4. **Smart Fix Center (`UserReviewStatus`):** Supports only `'pending' | 'acknowledged' | 'resolved' | 'dismissed'`. Marking `'resolved'` on `error` or `critical` findings is blocked (`422 REVALIDATION_REQUIRED`) unless a newer non-stale verification run clears the finding; `info` and `warning` findings require either revalidation clearance or `confirmManualResolution: true`. Acknowledgement (`acknowledged`) remains distinct from resolution (`resolved`).
5. **Non-atomic Storage + DB deletion recovery:** Storage object removal runs first (treating `404` as `already_missing`). If Storage deletion fails, `public.documents` is preserved (marked `processing_status: "failed"`) and `503 STORAGE_CLEANUP_FAILED` is returned for safe retry.
6. **Student Assistant Grounding (`POST /functions/v1/assistant`):** Reloads authoritative `applications`, `application_requirements`, `requirement_templates`, `documents` metadata (no PII `extracted_data`), and latest non-stale `verification_runs`/`verification_findings` via RLS on every request; treats `conversationHistory` as untrusted context; enforces DB-allowlisted URLs (stripping unverified links); never promotes `starter_unverified` templates to `confirmedFacts`; and explicitly populates `cannotVerify` when claims lack verified records.
