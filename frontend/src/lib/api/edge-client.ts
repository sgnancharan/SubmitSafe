import { getSupabasePublicEnv } from "../supabase/env";

export interface EdgeApiError {
  code: string;
  message: string;
  details?: unknown;
}

export class EdgeFunctionError extends Error {
  readonly code: string;
  readonly status: number;
  readonly details?: unknown;

  constructor(status: number, error: EdgeApiError) {
    super(error.message);
    this.name = "EdgeFunctionError";
    this.status = status;
    this.code = error.code;
    this.details = error.details;
  }
}

export type UserReviewStatus =
  | "pending"
  | "acknowledged"
  | "resolved"
  | "dismissed";

export type OverallReadiness =
  | "pending"
  | "ready"
  | "needs_attention"
  | "incomplete"
  | "not_ready";

export type FindingSeverity = "info" | "warning" | "error" | "critical";

export type FindingType =
  | "missing_document"
  | "expired_document"
  | "name_mismatch"
  | "date_inconsistency"
  | "unreadable_document"
  | "incomplete_information"
  | "requirement_not_met"
  | "other";

export interface ApplicationRequirementDto {
  id: string;
  application_id: string;
  source_document_id: string | null;
  code: string;
  title: string;
  description: string;
  required_document_type: string;
  validation_rules: Record<string, unknown>;
  source_reference: string | null;
  status: "proposed" | "confirmed" | "rejected";
  confirmed_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface VerificationFindingDto {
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

export interface GetTemplatesResponse {
  systemTypes: Array<{
    id: string;
    slug: string;
    name: string;
    description: string;
    is_active: boolean;
    created_at: string;
  }>;
  systemTemplates: Array<{
    id: string;
    application_type_id: string;
    code: string;
    title: string;
    description: string;
    required_document_type: string;
    validation_rules: Record<string, unknown>;
    source_reference: string | null;
    source_verified_at: string | null;
    is_active: boolean;
    created_at: string;
  }>;
  applicationRequirements: ApplicationRequirementDto[];
}

export interface ConfirmRequirementsEditInput {
  id: string;
  title?: string;
  description?: string;
  requiredDocumentType?: string;
  validationRules?: Record<string, unknown>;
  status: "confirmed" | "rejected";
}

export interface ConfirmRequirementsResponse {
  applicationId: string;
  confirmedCount: number;
  rejectedCount: number;
  requirements: ApplicationRequirementDto[];
}

export interface ExtractRequirementsResponse {
  applicationId: string;
  status: "proposed";
  requiresUserConfirmation: true;
  extractionModel: string;
  extractedRequirements: ApplicationRequirementDto[];
  disclaimer: string;
}

export interface DocumentClassificationResponse {
  documentId: string;
  applicationId: string;
  documentType: string;
  confidence: number;
  quality: {
    status: "ok" | "low_quality" | "unreadable";
    issues: string[];
  };
  processingStatus: string;
}

export interface DocumentExtractionResponse
  extends DocumentClassificationResponse {
  extractionResultId: string | null;
  extractionModel: string;
  extractedFields: Record<string, unknown>;
}

export interface ReplaceDocumentResponse {
  replacedDocumentId: string;
  newDocumentId: string;
  applicationId: string;
  invalidatedRunIds: string[];
  oldStorageCleanupStatus: "deleted" | "already_missing";
}

export interface DeleteDocumentResponse {
  deletedDocumentId: string;
  applicationId: string;
  invalidatedRunIds: string[];
  storageCleanupStatus: "deleted" | "already_missing";
}

export interface ScoreComponentDto {
  key: string;
  label: string;
  score: number;
  maxScore: number;
  details: string;
}

export interface AnalyzeApplicationResponse {
  verificationRunId: string;
  applicationId: string;
  status: "completed";
  overallReadiness: OverallReadiness;
  readinessScore: {
    total: number;
    max: number;
    components: ScoreComponentDto[];
  };
  summary: string;
  disclaimer: string;
  findings: VerificationFindingDto[];
  documentStatuses: Array<{
    documentId: string;
    documentType: string;
    processingStatus: string;
    extractionStatus: string;
  }>;
  reusedExtractions: number;
  reprocessedDocuments: number;
  invalidatedRunCount: number;
}

export interface RevalidateApplicationResponse
  extends AnalyzeApplicationResponse {
  invalidationReason: string;
}

export interface ReviewFindingResponse {
  finding: VerificationFindingDto;
}

export interface EdgeClientDeps {
  getAccessToken: () => Promise<string | null>;
  fetchFn?: typeof fetch;
  supabaseUrl?: string;
  anonKey?: string;
}

async function callEdgeFunction<T>(
  path: string,
  init: { method: "GET" | "POST" | "PATCH" | "DELETE"; body?: unknown },
  deps: EdgeClientDeps,
): Promise<T> {
  const token = await deps.getAccessToken();
  if (!token) {
    throw new EdgeFunctionError(401, {
      code: "UNAUTHORIZED",
      message: "Sign in to invoke SUBMITSAFE services.",
    });
  }

  const env = deps.supabaseUrl && deps.anonKey
    ? { url: deps.supabaseUrl, anonKey: deps.anonKey }
    : getSupabasePublicEnv();

  const fetchFn = deps.fetchFn ?? fetch;
  const response = await fetchFn(`${env.url}/functions/v1/${path}`, {
    method: init.method,
    headers: {
      Authorization: `Bearer ${token}`,
      apikey: env.anonKey,
      ...(init.body !== undefined
        ? { "Content-Type": "application/json" }
        : {}),
    },
    ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
  });

  const payload = (await response.json().catch(() => null)) as
    | { error?: EdgeApiError }
    | T
    | null;

  if (!response.ok) {
    const err =
      payload && typeof payload === "object" && "error" in payload &&
        payload.error
        ? payload.error
        : {
          code: "EDGE_REQUEST_FAILED",
          message: `Request failed with status ${response.status}.`,
        };
    throw new EdgeFunctionError(response.status, err);
  }

  return payload as T;
}

/**
 * Typed frontend client for SUBMITSAFE authenticated Supabase Edge Functions.
 * Never holds service-role credentials and never transmits client-supplied user IDs.
 */
export function createSubmitSafeEdgeClient(deps: EdgeClientDeps) {
  return {
    getTemplates(applicationId?: string) {
      const query = applicationId
        ? `?applicationId=${encodeURIComponent(applicationId)}`
        : "";
      return callEdgeFunction<GetTemplatesResponse>(
        `templates${query}`,
        { method: "GET" },
        deps,
      );
    },

    confirmRequirements(params: {
      applicationId: string;
      requirements: ConfirmRequirementsEditInput[];
    }) {
      return callEdgeFunction<ConfirmRequirementsResponse>(
        "templates/confirm",
        { method: "POST", body: params },
        deps,
      );
    },

    extractRequirements(params: {
      applicationId: string;
      sourceType: "text" | "document";
      guidelineText?: string;
      documentId?: string;
    }) {
      return callEdgeFunction<ExtractRequirementsResponse>(
        "requirements/extract",
        { method: "POST", body: params },
        deps,
      );
    },

    classifyDocument(documentId: string) {
      return callEdgeFunction<DocumentClassificationResponse>(
        "documents/classify",
        { method: "POST", body: { documentId } },
        deps,
      );
    },

    extractDocument(documentId: string) {
      return callEdgeFunction<DocumentExtractionResponse>(
        "documents/extract",
        { method: "POST", body: { documentId } },
        deps,
      );
    },

    replaceDocument(params: { oldDocumentId: string; newDocumentId: string }) {
      return callEdgeFunction<ReplaceDocumentResponse>(
        "documents/replace",
        { method: "POST", body: params },
        deps,
      );
    },

    deleteDocument(documentId: string) {
      return callEdgeFunction<DeleteDocumentResponse>(
        `documents/${encodeURIComponent(documentId)}`,
        { method: "DELETE" },
        deps,
      );
    },

    analyzeApplication(params: {
      applicationId: string;
      documentIds?: string[];
      forceReextract?: boolean;
    }) {
      return callEdgeFunction<AnalyzeApplicationResponse>(
        "analyze",
        { method: "POST", body: params },
        deps,
      );
    },

    revalidateApplication(params: {
      applicationId: string;
      invalidationReason?: "document_replaced" | "template_updated" | "manual";
    }) {
      return callEdgeFunction<RevalidateApplicationResponse>(
        "revalidate",
        { method: "POST", body: params },
        deps,
      );
    },

    reviewFinding(params: {
      findingId: string;
      userReviewStatus: UserReviewStatus;
      confirmManualResolution?: boolean;
    }) {
      return callEdgeFunction<ReviewFindingResponse>(
        "findings/review",
        { method: "PATCH", body: params },
        deps,
      );
    },
  };
}
