import type { SupabaseClient } from "@supabase/supabase-js";
import { type AuthResult, requireAuthenticatedUser } from "../_shared/auth.ts";
import { handleCorsPreflight } from "../_shared/cors.ts";
import {
  extractProposedRequirements,
  type PipelineDeps,
} from "../_shared/extraction_pipeline.ts";
import {
  enforceGeminiRateLimit,
  type RateLimitEnforceFn,
} from "../_shared/rate_limit.ts";
import { errorResponse, jsonResponse } from "../_shared/response.ts";
import {
  assertOwnedApplication,
  createServiceRoleClient,
  getOwnedDocumentForProcessing,
} from "../_shared/service_client.ts";
import { isValidUuid, parseJsonBody } from "../_shared/validation.ts";

const MAX_GUIDELINE_TEXT_CHARS = 50_000;

export interface RequirementsHandlerDeps extends PipelineDeps {
  authenticateFn?: (req: Request) => Promise<AuthResult>;
  serviceClientFactory?: () => SupabaseClient;
  rateLimitFn?: RateLimitEnforceFn;
}

/**
 * Handles `POST /functions/v1/requirements/extract`.
 * Treats uploaded guidelines as untrusted input and saves candidates strictly
 * as `status = 'proposed'` in `public.application_requirements` (never into the
 * global `requirement_templates` catalog).
 */
export async function handleRequirementsRequest(
  req: Request,
  deps: RequirementsHandlerDeps = {},
): Promise<Response> {
  const preflight = handleCorsPreflight(req);
  if (preflight) {
    return preflight;
  }

  const normalizedPath = new URL(req.url).pathname.replace(/\/+$/, "");
  if (!normalizedPath.endsWith("/requirements/extract")) {
    return errorResponse(
      req,
      "NOT_FOUND",
      "Unsupported requirements endpoint. Use /requirements/extract.",
      404,
    );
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

  const parsedBody = await parseJsonBody<{
    applicationId?: unknown;
    sourceType?: unknown;
    documentId?: unknown;
    guidelineText?: unknown;
  }>(req);
  if (!parsedBody.ok) {
    return parsedBody.response;
  }

  if ("user_id" in parsedBody.data || "userId" in parsedBody.data) {
    return errorResponse(
      req,
      "FORBIDDEN_FIELD",
      "Client-supplied user identifiers are not permitted.",
      400,
    );
  }

  const { applicationId, sourceType, documentId, guidelineText } =
    parsedBody.data;
  if (!isValidUuid(applicationId)) {
    return errorResponse(
      req,
      "INVALID_APPLICATION_ID",
      "A valid UUID applicationId is required.",
      400,
    );
  }

  if (sourceType !== "text" && sourceType !== "document") {
    return errorResponse(
      req,
      "INVALID_SOURCE_TYPE",
      "sourceType must be 'text' or 'document'.",
      400,
    );
  }

  if (sourceType === "document" && !isValidUuid(documentId)) {
    return errorResponse(
      req,
      "INVALID_DOCUMENT_ID",
      "A valid UUID documentId is required when sourceType is 'document'.",
      400,
    );
  }

  if (sourceType === "text") {
    if (
      typeof guidelineText !== "string" ||
      guidelineText.trim().length < 20 ||
      guidelineText.length > MAX_GUIDELINE_TEXT_CHARS
    ) {
      return errorResponse(
        req,
        "INVALID_GUIDELINE_TEXT",
        `guidelineText must be between 20 and ${MAX_GUIDELINE_TEXT_CHARS} characters.`,
        400,
      );
    }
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

  if (sourceType === "document") {
    try {
      const sourceDoc = await getOwnedDocumentForProcessing(
        authResult.context,
        documentId as string,
      );
      if (sourceDoc.application_id !== applicationId) {
        return errorResponse(
          req,
          "NOT_FOUND",
          "Source document not found or does not belong to this application.",
          404,
        );
      }
      if (sourceDoc.processing_status === "deleting") {
        return errorResponse(
          req,
          "DOCUMENT_DELETING",
          "Source document is pending deletion and cannot be processed.",
          409,
          { retryable: true },
        );
      }
    } catch {
      return errorResponse(
        req,
        "NOT_FOUND",
        "Source document not found or does not belong to this application.",
        404,
      );
    }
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
    const { requirements, model } = await extractProposedRequirements(
      authResult.context,
      {
        applicationId,
        guidelineText: sourceType === "text"
          ? (guidelineText as string)
          : undefined,
        documentId: sourceType === "document"
          ? (documentId as string)
          : undefined,
      },
      deps,
    );

    if (requirements.length === 0) {
      return jsonResponse(req, {
        applicationId,
        status: "proposed",
        requiresUserConfirmation: true,
        extractionModel: model,
        extractedRequirements: [],
        disclaimer:
          "Extracted requirements are proposed drafts from untrusted input and must be reviewed and confirmed before verification.",
      });
    }

    const { data: existingReqs, error: existingErr } = await authResult.context
      .supabase
      .from("application_requirements")
      .select("code, status")
      .eq("application_id", applicationId)
      .eq("user_id", authResult.context.userId);

    if (existingErr) {
      return errorResponse(
        req,
        "PERSISTENCE_FAILED",
        "Unable to verify existing application requirements.",
        500,
      );
    }

    const confirmedCodes = new Set(
      ((existingReqs ?? []) as Array<{ code: string; status: string }>)
        .filter((r) => r.status === "confirmed")
        .map((r) => r.code),
    );

    const rowsToUpsert = requirements
      .filter((item) => !confirmedCodes.has(item.code))
      .map((item) => ({
        application_id: applicationId,
        user_id: authResult.context.userId,
        source_document_id: sourceType === "document"
          ? (documentId as string)
          : null,
        code: item.code,
        title: item.title,
        description: item.description,
        required_document_type: item.requiredDocumentType,
        is_mandatory: item.isMandatory,
        accepted_formats: item.acceptedFormats,
        validity_guidance: item.validityGuidance,
        official_source_url: item.officialSourceUrl,
        obtain_instructions: item.obtainInstructions,
        provenance_status: "ai_proposed",
        validation_rules: item.validationRules,
        source_reference: item.sourceQuote,
        status: "proposed",
        confirmed_at: null,
      }));

    if (rowsToUpsert.length === 0) {
      return jsonResponse(req, {
        applicationId,
        status: "proposed",
        requiresUserConfirmation: true,
        extractionModel: model,
        extractedRequirements: [],
        disclaimer:
          "Extracted requirements are proposed drafts from untrusted input and must be reviewed and confirmed before verification.",
      });
    }

    // Write only after RLS ownership verification of application + optional source document.
    const { data: savedRows, error: upsertError } = await serviceClient
      .from("application_requirements")
      .upsert(rowsToUpsert, {
        onConflict: "application_id,code",
      })
      .select(
        "id, application_id, source_document_id, code, title, description, required_document_type, is_mandatory, accepted_formats, validity_guidance, official_source_url, obtain_instructions, provenance_status, validation_rules, source_reference, status, confirmed_at, created_at, updated_at",
      );

    if (upsertError || !savedRows) {
      return errorResponse(
        req,
        "PERSISTENCE_FAILED",
        "Unable to save proposed application requirements.",
        500,
      );
    }

    return jsonResponse(req, {
      applicationId,
      status: "proposed",
      requiresUserConfirmation: true,
      extractionModel: model,
      extractedRequirements: savedRows,
      disclaimer:
        "Extracted requirements are proposed drafts from untrusted input and must be reviewed and confirmed before verification.",
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "";
    if (
      message.includes("not found or not owned") ||
      message.includes("does not belong")
    ) {
      return errorResponse(
        req,
        "NOT_FOUND",
        "Source document not found or does not belong to this application.",
        404,
      );
    }
    if (message === "DOCUMENT_DELETING") {
      return errorResponse(
        req,
        "DOCUMENT_DELETING",
        "Source document is pending deletion and cannot be processed.",
        409,
        { retryable: true },
      );
    }
    if (message === "FILE_TOO_LARGE_FOR_EDGE_PROCESSING") {
      return errorResponse(
        req,
        "FILE_TOO_LARGE",
        "Guideline document exceeds the 15 MiB Edge processing limit.",
        422,
      );
    }
    if (message === "DOCUMENT_SIGNATURE_MISMATCH") {
      return errorResponse(
        req,
        "UNSUPPORTED_MEDIA_TYPE",
        "Uploaded document content does not match a supported file signature.",
        415,
      );
    }
    if (message === "UNSUPPORTED_DOCUMENT_MIME_TYPE") {
      return errorResponse(
        req,
        "UNSUPPORTED_MEDIA_TYPE",
        "Document MIME type is not supported for requirement extraction.",
        422,
      );
    }

    return errorResponse(
      req,
      "REQUIREMENT_EXTRACTION_FAILED",
      "Unable to extract requirements right now. Please try again.",
      502,
    );
  }
}
