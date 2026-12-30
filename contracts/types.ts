/**
 * Shared API and database contract types for SUBMITSAFE.
 * Consumed as the canonical reference between `frontend/` and `supabase/functions/`.
 */

export interface ApiErrorDetail {
  code: string;
  message: string;
  details?: unknown;
}

export interface ApiErrorResponse {
  error: ApiErrorDetail;
  timestamp: string;
}

export interface HealthCheckResponse {
  status: "ok";
  service: "submitsafe-edge";
  function: "health";
  version: string;
  timestamp: string;
}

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
  | "failed"
  | "deleting";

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

export type SupportedDocumentMimeType =
  | "application/pdf"
  | "image/jpeg"
  | "image/png"
  | "image/webp";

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

export interface ProfileRecord {
  id: string;
  full_name: string | null;
  created_at: string;
  updated_at: string;
}

export interface ApplicationTypeRecord {
  id: string;
  slug: string;
  name: string;
  description: string;
  is_active: boolean;
  created_at: string;
}

export interface RequirementTemplateRecord {
  id: string;
  application_type_id: string;
  code: string;
  title: string;
  description: string;
  required_document_type: string;
  is_mandatory: boolean;
  accepted_formats: SupportedDocumentMimeType[];
  validity_guidance: string | null;
  official_source_url: string | null;
  obtain_instructions: string;
  provenance_status: TemplateProvenanceStatus;
  validation_rules: Record<string, unknown>;
  source_reference: string | null;
  source_verified_at: string | null;
  is_active: boolean;
  created_at: string;
}

export interface ApplicationRequirementRecord {
  id: string;
  application_id: string;
  user_id: string;
  source_document_id: string | null;
  code: string;
  title: string;
  description: string;
  required_document_type: string;
  is_mandatory: boolean;
  accepted_formats: SupportedDocumentMimeType[];
  validity_guidance: string | null;
  official_source_url: string | null;
  obtain_instructions: string;
  provenance_status: ApplicationRequirementProvenanceStatus;
  validation_rules: Record<string, unknown>;
  source_reference: string | null;
  status: ApplicationRequirementStatus;
  confirmed_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface ApplicationRecord {
  id: string;
  user_id: string;
  application_type_id: string;
  title: string;
  status: ApplicationStatus;
  created_at: string;
  updated_at: string;
}

export interface DocumentRecord {
  id: string;
  application_id: string;
  user_id: string;
  original_filename: string;
  storage_path: string;
  mime_type: string;
  file_size: number;
  document_type: string;
  processing_status: DocumentProcessingStatus;
  uploaded_at: string;
}

export interface ExtractionResultRecord {
  id: string;
  document_id: string;
  extracted_data: Record<string, unknown>;
  extraction_model: string;
  extraction_status: ExtractionStatus;
  created_at: string;
}

export interface VerificationRunRecord {
  id: string;
  application_id: string;
  user_id: string;
  status: VerificationRunStatus;
  overall_readiness: OverallReadiness;
  readiness_score: number | null;
  score_breakdown: ReadinessScoreBreakdown | Record<string, unknown>;
  is_stale: boolean;
  invalidated_at: string | null;
  summary: string;
  created_at: string;
  completed_at: string | null;
}

export interface VerificationFindingRecord {
  id: string;
  verification_run_id: string;
  document_id: string | null;
  requirement_template_id: string | null;
  finding_type: FindingType;
  severity: FindingSeverity;
  description: string;
  evidence: Record<string, unknown>;
  suggested_action: string;
  user_review_status: UserReviewStatus;
  created_at: string;
}

export interface AssistantHistoryTurn {
  role: "user" | "assistant";
  content: string;
}

export interface AssistantRequest {
  applicationId: string;
  question: string;
  conversationHistory?: AssistantHistoryTurn[];
}

export interface AssistantContextSummary {
  confirmedRequirementCount: number;
  proposedRequirementCount: number;
  verifiedOfficialTemplateCount: number;
  starterUnverifiedTemplateCount: number;
  uploadedDocumentCount: number;
  hasActiveVerificationRun: boolean;
}

export interface AssistantResponse {
  applicationId: string;
  model: string;
  answer: string;
  confirmedFacts: string[];
  verifiedOfficialGuidance: string[];
  unverifiedStarterGuidance: string[];
  aiSuggestions: string[];
  cannotVerify: string[];
  citedUrls: string[];
  contextSummary: AssistantContextSummary;
  disclaimer: string;
}
