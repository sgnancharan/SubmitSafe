import type { SupabaseClient } from "@supabase/supabase-js";
import type { FindingSeverity, UserReviewStatus } from "../_shared/types.ts";
import { type AuthResult, requireAuthenticatedUser } from "../_shared/auth.ts";
import { handleCorsPreflight } from "../_shared/cors.ts";
import { errorResponse, jsonResponse } from "../_shared/response.ts";
import { createServiceRoleClient } from "../_shared/service_client.ts";
import { isValidUuid, parseJsonBody } from "../_shared/validation.ts";

const ALLOWED_REVIEW_STATUSES = new Set<UserReviewStatus>([
  "pending",
  "acknowledged",
  "resolved",
  "dismissed",
]);

export interface FindingsHandlerDeps {
  authenticateFn?: (req: Request) => Promise<AuthResult>;
  serviceClientFactory?: () => SupabaseClient;
}

/**
 * Handles `PATCH /functions/v1/findings/review` for Smart Fix Center actions.
 * - Uses the existing `UserReviewStatus` enum (`pending`, `acknowledged`, `resolved`, `dismissed`).
 * - Never auto-resolves findings from Gemini suggestions.
 * - Resolving a `critical` finding requires either a newer passing verification
 *   run (`is_stale = false`) where the finding no longer recurs, or an explicit
 *   non-critical manual confirmation.
 */
export async function handleFindingsRequest(
  req: Request,
  deps: FindingsHandlerDeps = {},
): Promise<Response> {
  const preflight = handleCorsPreflight(req);
  if (preflight) {
    return preflight;
  }

  const normalizedPath = new URL(req.url).pathname.replace(/\/+$/, "");
  if (!normalizedPath.endsWith("/findings/review")) {
    return errorResponse(
      req,
      "NOT_FOUND",
      "Unsupported findings endpoint. Use /findings/review.",
      404,
    );
  }

  if (req.method !== "PATCH") {
    return errorResponse(
      req,
      "METHOD_NOT_ALLOWED",
      `Method ${req.method} is not allowed. Use PATCH.`,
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
    findingId?: unknown;
    userReviewStatus?: unknown;
    confirmManualResolution?: unknown;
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

  const { findingId, userReviewStatus, confirmManualResolution } = parsed.data;
  if (!isValidUuid(findingId)) {
    return errorResponse(
      req,
      "INVALID_FINDING_ID",
      "A valid UUID findingId is required.",
      400,
    );
  }

  if (
    typeof userReviewStatus !== "string" ||
    !ALLOWED_REVIEW_STATUSES.has(userReviewStatus as UserReviewStatus)
  ) {
    return errorResponse(
      req,
      "INVALID_REVIEW_STATUS",
      "userReviewStatus must be one of: pending, acknowledged, resolved, dismissed.",
      400,
    );
  }

  // Verify ownership through RLS-scoped SELECT on verification_findings + verification_runs.
  const { data: finding, error: findErr } = await authResult.context.supabase
    .from("verification_findings")
    .select(
      "id, verification_run_id, document_id, finding_type, severity, user_review_status, created_at",
    )
    .eq("id", findingId)
    .maybeSingle();

  if (findErr || !finding) {
    return errorResponse(
      req,
      "NOT_FOUND",
      "Verification finding not found or access denied.",
      404,
    );
  }

  const findingRow = finding as {
    id: string;
    verification_run_id: string;
    document_id: string | null;
    finding_type: string;
    severity: FindingSeverity;
    user_review_status: UserReviewStatus;
    created_at: string;
  };

  const { data: parentRun, error: runErr } = await authResult.context.supabase
    .from("verification_runs")
    .select("id, application_id, user_id, created_at")
    .eq("id", findingRow.verification_run_id)
    .eq("user_id", authResult.context.userId)
    .maybeSingle();

  if (runErr || !parentRun) {
    return errorResponse(
      req,
      "NOT_FOUND",
      "Parent verification run not found or access denied.",
      404,
    );
  }

  const runRow = parentRun as {
    id: string;
    application_id: string;
    created_at: string;
  };

  if (userReviewStatus === "resolved") {
    // Check if a newer completed, non-stale verification run already verified this issue away.
    const { data: newerRuns, error: newerRunsErr } = await authResult.context
      .supabase
      .from("verification_runs")
      .select("id, status, is_stale, created_at")
      .eq("application_id", runRow.application_id)
      .eq("user_id", authResult.context.userId)
      .eq("status", "completed")
      .eq("is_stale", false)
      .gt("created_at", runRow.created_at)
      .order("created_at", { ascending: false })
      .limit(1);

    if (newerRunsErr) {
      return errorResponse(
        req,
        "QUERY_FAILED",
        "Unable to verify whether this finding cleared in the latest run.",
        500,
      );
    }

    const latestNewerRun = (newerRuns ?? [])[0] as { id: string } | undefined;

    let verifiedClearedByRevalidation = false;
    if (latestNewerRun) {
      let recurringQuery = authResult.context.supabase
        .from("verification_findings")
        .select("id")
        .eq("verification_run_id", latestNewerRun.id)
        .eq("finding_type", findingRow.finding_type);

      if (findingRow.document_id !== null) {
        recurringQuery = recurringQuery.eq(
          "document_id",
          findingRow.document_id,
        );
      } else {
        recurringQuery = recurringQuery.is("document_id", null);
      }

      const { data: recurring, error: recurringErr } = await recurringQuery
        .limit(1);

      if (recurringErr) {
        return errorResponse(
          req,
          "QUERY_FAILED",
          "Unable to verify whether this finding cleared in the latest run.",
          500,
        );
      }

      verifiedClearedByRevalidation = (recurring ?? []).length === 0;
    }

    if (!verifiedClearedByRevalidation) {
      if (
        findingRow.severity === "critical" ||
        findingRow.severity === "error"
      ) {
        return errorResponse(
          req,
          "REVALIDATION_REQUIRED",
          "Error and critical findings cannot be manually resolved; revalidation must confirm the issue is fixed.",
          422,
        );
      }
      if (confirmManualResolution !== true) {
        return errorResponse(
          req,
          "CONFIRMATION_REQUIRED",
          "Resolving an un-revalidated warning or info finding requires explicit confirmManualResolution: true or a passing revalidation run.",
          422,
        );
      }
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

  const { data: updated, error: updateErr } = await serviceClient
    .from("verification_findings")
    .update({ user_review_status: userReviewStatus })
    .eq("id", findingRow.id)
    .eq("verification_run_id", findingRow.verification_run_id)
    .select(
      "id, verification_run_id, document_id, requirement_template_id, finding_type, severity, description, evidence, suggested_action, user_review_status, created_at",
    )
    .single();

  if (updateErr || !updated) {
    return errorResponse(
      req,
      "UPDATE_FAILED",
      "Unable to update finding review status.",
      500,
    );
  }

  return jsonResponse(req, {
    finding: updated,
  });
}
