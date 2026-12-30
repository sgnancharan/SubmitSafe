import type { SupabaseClient } from "@supabase/supabase-js";
import {
  AnalysisInProgressError,
  StaleAnalysisLockError,
} from "../_shared/analysis_lock.ts";
import { StaleExtractionLockError } from "../_shared/extraction_pipeline.ts";
import {
  AnalysisContinuationRequiredError,
  type AnalysisExecutionResult,
  runApplicationAnalysis,
} from "../_shared/analysis_service.ts";
import { type AuthResult, requireAuthenticatedUser } from "../_shared/auth.ts";
import { handleCorsPreflight } from "../_shared/cors.ts";
import type { PipelineDeps } from "../_shared/extraction_pipeline.ts";
import {
  enforceGeminiRateLimit,
  type RateLimitEnforceFn,
} from "../_shared/rate_limit.ts";
import { errorResponse, jsonResponse } from "../_shared/response.ts";
import {
  assertOwnedApplication,
  createServiceRoleClient,
} from "../_shared/service_client.ts";
import { isValidUuid, parseJsonBody } from "../_shared/validation.ts";

export interface AnalyzeHandlerDeps extends PipelineDeps {
  authenticateFn?: (req: Request) => Promise<AuthResult>;
  serviceClientFactory?: () => SupabaseClient;
  rateLimitFn?: RateLimitEnforceFn;
  analysisRunner?: typeof runApplicationAnalysis;
  todayIso?: string;
  executionBudgetMs?: number;
  minExtractionBudgetMs?: number;
  maxExtractionsPerRun?: number;
  nowMs?: () => number;
}

/**
 * Handles `POST /functions/v1/analyze` for application-level readiness checks.
 */
export async function handleAnalyzeRequest(
  req: Request,
  deps: AnalyzeHandlerDeps = {},
): Promise<Response> {
  const preflight = handleCorsPreflight(req);
  if (preflight) {
    return preflight;
  }

  if (req.method !== "POST") {
    return errorResponse(
      req,
      "METHOD_NOT_ALLOWED",
      `Method ${req.method} is not allowed. Use POST.`,
      405,
    );
  }

  const authResult = await (deps.authenticateFn ?? requireAuthenticatedUser)(
    req,
  );
  if (!authResult.ok) {
    return authResult.response;
  }

  const parsed = await parseJsonBody<{
    applicationId?: unknown;
    documentIds?: unknown;
    forceReextract?: unknown;
  }>(req);
  if (!parsed.ok) {
    return parsed.response;
  }

  if (
    "user_id" in parsed.data ||
    "userId" in parsed.data ||
    "lockToken" in parsed.data ||
    "lock_token" in parsed.data
  ) {
    return errorResponse(
      req,
      "FORBIDDEN_FIELD",
      "Client-supplied user identifiers or lock tokens are not permitted.",
      400,
    );
  }

  const { applicationId, documentIds, forceReextract } = parsed.data;
  if (!isValidUuid(applicationId)) {
    return errorResponse(
      req,
      "INVALID_APPLICATION_ID",
      "A valid UUID applicationId is required.",
      400,
    );
  }

  let validatedDocumentIds: string[] | undefined;
  if (documentIds !== undefined) {
    if (
      !Array.isArray(documentIds) ||
      documentIds.length === 0 ||
      !documentIds.every((id) => isValidUuid(id))
    ) {
      return errorResponse(
        req,
        "INVALID_DOCUMENT_IDS",
        "documentIds must be omitted or a non-empty array of valid application document UUIDs.",
        400,
      );
    }
    validatedDocumentIds = documentIds;
  }

  let serviceClient: SupabaseClient;
  try {
    serviceClient = (deps.serviceClientFactory ?? createServiceRoleClient)();
  } catch {
    return errorResponse(
      req,
      "SERVER_MISCONFIGURED",
      "Server runtime configuration is incomplete.",
      500,
    );
  }

  try {
    await assertOwnedApplication(authResult.context, applicationId);
  } catch {
    return errorResponse(
      req,
      "NOT_FOUND",
      "Application not found or access denied.",
      404,
    );
  }

  const rateLimited = await (deps.rateLimitFn ?? enforceGeminiRateLimit)(
    req,
    serviceClient,
    authResult.context.userId,
    "gemini_extract",
  );
  if (rateLimited) {
    return rateLimited;
  }

  try {
    const runner = deps.analysisRunner ?? runApplicationAnalysis;
    const result: AnalysisExecutionResult = await runner(
      authResult.context,
      {
        applicationId,
        documentIds: validatedDocumentIds,
        forceReextract: forceReextract === true,
        invalidatePreviousRuns: true,
        todayIso: deps.todayIso,
        executionBudgetMs: deps.executionBudgetMs,
        minExtractionBudgetMs: deps.minExtractionBudgetMs,
        maxExtractionsPerRun: deps.maxExtractionsPerRun,
        nowMs: deps.nowMs,
      },
      serviceClient,
      deps,
    );

    return jsonResponse(req, result);
  } catch (err) {
    if (err instanceof AnalysisContinuationRequiredError) {
      return jsonResponse(
        req,
        {
          status: "partial",
          code: "ANALYSIS_CONTINUATION_REQUIRED",
          retryable: true,
          applicationId: err.details.applicationId,
          processedCount: err.details.processedCount,
          reusedCount: err.details.reusedCount,
          remainingDocumentCount: err.details.remainingDocumentIds.length,
          remainingDocumentIds: err.details.remainingDocumentIds,
          totalDocuments: err.details.totalDocuments,
          suggestedRetryPayload: {
            applicationId: err.details.applicationId,
            forceReextract: false,
          },
          message:
            "Partial extraction progress was saved without altering the current verification run. Retry analysis to finish remaining documents.",
        },
        202,
      );
    }
    const msg = err instanceof Error ? err.message : "";
    if (msg.includes("not found or not owned")) {
      return errorResponse(
        req,
        "NOT_FOUND",
        "Application not found or access denied.",
        404,
      );
    }
    if (
      msg === "EMPTY_DOCUMENT_IDS" ||
      msg === "INVALID_DOCUMENT_IDS_FOR_APPLICATION"
    ) {
      return errorResponse(
        req,
        "INVALID_DOCUMENT_IDS",
        "All documentIds must belong to the target application.",
        400,
      );
    }
    if (msg === "PARTIAL_ANALYSIS_NOT_SUPPORTED") {
      return errorResponse(
        req,
        "PARTIAL_ANALYSIS_NOT_SUPPORTED",
        "Partial-document readiness scoring is not supported. Omit documentIds or include all documents in the application.",
        400,
      );
    }
    if (
      err instanceof AnalysisInProgressError || msg === "ANALYSIS_IN_PROGRESS"
    ) {
      const expiresAt = err instanceof AnalysisInProgressError
        ? err.expiresAt
        : null;
      return errorResponse(
        req,
        "ANALYSIS_IN_PROGRESS",
        "An analysis or revalidation run is already in progress for this application. Retry shortly.",
        409,
        expiresAt
          ? { retryable: true, lockExpiresAt: expiresAt }
          : { retryable: true },
      );
    }
    if (
      err instanceof StaleAnalysisLockError ||
      err instanceof StaleExtractionLockError ||
      msg === "STALE_ANALYSIS_LOCK" ||
      msg === "STALE_EXTRACTION_LOCK"
    ) {
      return errorResponse(
        req,
        "ANALYSIS_LOCK_LOST",
        "This analysis lease expired or was reclaimed by a newer run. Please retry.",
        409,
        { retryable: true },
      );
    }
    if (msg === "DOCUMENT_DELETING") {
      return errorResponse(
        req,
        "DOCUMENT_DELETING",
        "One or more documents are pending deletion. Finish deleting them before running analysis.",
        409,
        { retryable: true },
      );
    }
    if (msg === "EXTRACTION_IN_PROGRESS") {
      return errorResponse(
        req,
        "EXTRACTION_IN_PROGRESS",
        "One or more documents are currently extracting. Retry analysis after extraction finishes.",
        409,
        { retryable: true },
      );
    }
    if (msg === "UNCONFIRMED_REQUIREMENTS_PENDING") {
      return errorResponse(
        req,
        "UNCONFIRMED_REQUIREMENTS",
        "Confirm extracted requirements via /templates/confirm before running verification.",
        422,
      );
    }
    if (msg === "NO_CONFIRMED_REQUIREMENTS") {
      return errorResponse(
        req,
        "NO_CONFIRMED_REQUIREMENTS",
        "No confirmed requirements or active templates exist for this application.",
        422,
      );
    }

    return errorResponse(
      req,
      "ANALYSIS_FAILED",
      "Unable to complete application analysis right now.",
      502,
    );
  }
}
