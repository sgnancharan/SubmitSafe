import type { SupabaseClient } from "@supabase/supabase-js";
import { runApplicationAnalysis } from "../_shared/analysis_service.ts";
import { type AuthResult, requireAuthenticatedUser } from "../_shared/auth.ts";
import { handleCorsPreflight } from "../_shared/cors.ts";
import type { PipelineDeps } from "../_shared/extraction_pipeline.ts";
import { errorResponse, jsonResponse } from "../_shared/response.ts";
import { createServiceRoleClient } from "../_shared/service_client.ts";
import { isValidUuid, parseJsonBody } from "../_shared/validation.ts";

export interface RevalidateHandlerDeps extends PipelineDeps {
  authenticateFn?: (req: Request) => Promise<AuthResult>;
  serviceClientFactory?: () => SupabaseClient;
  analysisRunner?: typeof runApplicationAnalysis;
  todayIso?: string;
}

/**
 * Handles `POST /functions/v1/revalidate`.
 * Reuses unchanged document extractions, reprocesses invalidated/new documents,
 * marks prior runs stale (`is_stale = true`) without deleting history, and
 * persists a new verification run.
 */
export async function handleRevalidateRequest(
  req: Request,
  deps: RevalidateHandlerDeps = {},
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
    invalidationReason?: unknown;
  }>(req);
  if (!parsed.ok) {
    return parsed.response;
  }

  if ("user_id" in parsed.data || "userId" in parsed.data) {
    return errorResponse(
      req,
      "FORBIDDEN_FIELD",
      "Client-supplied user identifiers are not permitted.",
      400,
    );
  }

  const { applicationId, invalidationReason } = parsed.data;
  if (!isValidUuid(applicationId)) {
    return errorResponse(
      req,
      "INVALID_APPLICATION_ID",
      "A valid UUID applicationId is required.",
      400,
    );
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
    const runner = deps.analysisRunner ?? runApplicationAnalysis;
    const result = await runner(
      authResult.context,
      {
        applicationId,
        forceReextract: false,
        invalidatePreviousRuns: true,
        todayIso: deps.todayIso,
      },
      serviceClient,
      deps,
    );

    return jsonResponse(req, {
      ...result,
      invalidationReason: typeof invalidationReason === "string"
        ? invalidationReason
        : "manual",
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "";
    if (msg.includes("not found or not owned")) {
      return errorResponse(
        req,
        "NOT_FOUND",
        "Application not found or access denied.",
        404,
      );
    }
    if (msg === "UNCONFIRMED_REQUIREMENTS_PENDING") {
      return errorResponse(
        req,
        "UNCONFIRMED_REQUIREMENTS",
        "Confirm extracted requirements via /templates/confirm before revalidating.",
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
      "REVALIDATION_FAILED",
      "Unable to revalidate application right now.",
      502,
    );
  }
}
