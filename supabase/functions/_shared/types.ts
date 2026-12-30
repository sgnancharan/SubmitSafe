/**
 * Edge-runtime-local copy of canonical SUBMITSAFE contract types so
 * `supabase functions deploy --use-api` bundles cleanly inside `supabase/functions/`.
 * Must stay aligned with `contracts/types.ts`.
 */

export type ApplicationStatus =
  | "draft"
  | "collecting_documents"
  | "verifying"
  | "ready"
  | "needs_attention"
  | "archived";

export type DocumentProcessingStatus =
  | "pending_upload"
  | "uploaded"
  | "processing"
  | "extracted"
  | "failed";

export type ExtractionStatus =
  | "pending"
  | "processing"
  | "succeeded"
  | "failed";

export type VerificationRunStatus =
  | "queued"
  | "running"
  | "completed"
  | "failed";

export type OverallReadiness =
  | "pending"
  | "ready"
  | "needs_attention"
  | "incomplete"
  | "not_ready";

export type FindingType =
  | "missing_document"
  | "expired_document"
  | "name_mismatch"
  | "date_inconsistency"
  | "unreadable_document"
  | "incomplete_information"
  | "requirement_not_met"
  | "other";

export type FindingSeverity = "info" | "warning" | "error" | "critical";

export type UserReviewStatus =
  | "pending"
  | "acknowledged"
  | "resolved"
  | "dismissed";

export type ApplicationRequirementStatus =
  | "proposed"
  | "confirmed"
  | "rejected";

export type TemplateProvenanceStatus =
  | "verified_official"
  | "starter_unverified";

export type ApplicationRequirementProvenanceStatus =
  | "ai_proposed"
  | "user_confirmed"
  | "verified_official"
  | "rejected";

export interface ScoreComponent {
  key: string;
  label: string;
  score: number;
  maxScore: number;
  details: string;
}

export interface ReadinessScoreBreakdown {
  total: number;
  max: number;
  components: ScoreComponent[];
}
