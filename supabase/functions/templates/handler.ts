import type { SupabaseClient } from "@supabase/supabase-js";
import { type AuthResult, requireAuthenticatedUser } from "../_shared/auth.ts";
import { handleCorsPreflight } from "../_shared/cors.ts";
import { errorResponse, jsonResponse } from "../_shared/response.ts";
import {
  assertOwnedApplication,
  createServiceRoleClient,
} from "../_shared/service_client.ts";
import {
  isValidUuid,
  parseJsonBody,
  toRequirementCode,
} from "../_shared/validation.ts";

export interface TemplatesHandlerDeps {
  authenticateFn?: (req: Request) => Promise<AuthResult>;
  serviceClientFactory?: () => SupabaseClient;
}

interface ConfirmRequirementEdit {
  id?: unknown;
  code?: unknown;
  title?: unknown;
  description?: unknown;
  requiredDocumentType?: unknown;
  validationRules?: unknown;
  status?: unknown;
}

function sanitizeValidationRules(raw: unknown): Record<string, unknown> {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return { mustBeUnexpired: false, requireNameMatch: true };
  }
  const obj = raw as Record<string, unknown>;
  const out: Record<string, unknown> = {
    mustBeUnexpired: Boolean(obj.mustBeUnexpired),
    requireNameMatch: obj.requireNameMatch !== false,
  };
  if (
    typeof obj.maxAgeDays === "number" &&
    Number.isInteger(obj.maxAgeDays) &&
    obj.maxAgeDays > 0 &&
    obj.maxAgeDays <= 3650
  ) {
    out.maxAgeDays = obj.maxAgeDays;
  }
  return out;
}

/**
 * Handles:
 * - `GET /functions/v1/templates[?applicationId=<uuid>]`
 * - `POST /functions/v1/templates/confirm`
 */
export async function handleTemplatesRequest(
  req: Request,
  deps: TemplatesHandlerDeps = {},
): Promise<Response> {
  const preflight = handleCorsPreflight(req);
  if (preflight) {
    return preflight;
  }

  const url = new URL(req.url);
  const normalizedPath = url.pathname.replace(/\/+$/, "");
  const isConfirmRoute = normalizedPath.endsWith("/templates/confirm");
  const isListRoute = normalizedPath.endsWith("/templates");

  if (!isConfirmRoute && !isListRoute) {
    return errorResponse(
      req,
      "NOT_FOUND",
      "Unsupported templates endpoint.",
      404,
    );
  }

  const authResult = await (deps.authenticateFn ?? requireAuthenticatedUser)(
    req,
  );
  if (!authResult.ok) {
    return authResult.response;
  }

  if (isListRoute) {
    if (req.method !== "GET") {
      return errorResponse(
        req,
        "METHOD_NOT_ALLOWED",
        `Method ${req.method} is not allowed. Use GET.`,
        405,
      );
    }

    const applicationId = url.searchParams.get("applicationId");
    if (applicationId !== null && !isValidUuid(applicationId)) {
      return errorResponse(
        req,
        "INVALID_APPLICATION_ID",
        "applicationId must be a valid UUID.",
        400,
      );
    }

    const [
      { data: systemTypes, error: typesErr },
      { data: systemTemplates, error: tplErr },
    ] = await Promise.all([
      authResult.context.supabase
        .from("application_types")
        .select("id, slug, name, description, is_active, created_at")
        .order("name", { ascending: true }),
      authResult.context.supabase
        .from("requirement_templates")
        .select(
          "id, application_type_id, code, title, description, required_document_type, validation_rules, source_reference, source_verified_at, is_active, created_at",
        )
        .order("title", { ascending: true }),
    ]);

    if (typesErr || tplErr) {
      return errorResponse(
        req,
        "QUERY_FAILED",
        "Unable to load requirement templates.",
        500,
      );
    }

    let applicationRequirements: Array<Record<string, unknown>> = [];
    if (applicationId) {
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

      const { data: userReqs, error: userReqErr } = await authResult.context
        .supabase
        .from("application_requirements")
        .select(
          "id, application_id, source_document_id, code, title, description, required_document_type, validation_rules, source_reference, status, confirmed_at, created_at, updated_at",
        )
        .eq("application_id", applicationId)
        .eq("user_id", authResult.context.userId)
        .order("created_at", { ascending: true });

      if (userReqErr) {
        return errorResponse(
          req,
          "QUERY_FAILED",
          "Unable to load application requirements.",
          500,
        );
      }
      applicationRequirements = (userReqs ?? []) as Array<
        Record<string, unknown>
      >;
    }

    return jsonResponse(req, {
      systemTypes: systemTypes ?? [],
      systemTemplates: systemTemplates ?? [],
      applicationRequirements,
    });
  }

  // POST /functions/v1/templates/confirm
  if (req.method !== "POST") {
    return errorResponse(
      req,
      "METHOD_NOT_ALLOWED",
      `Method ${req.method} is not allowed. Use POST.`,
      405,
    );
  }

  const parsed = await parseJsonBody<{
    applicationId?: unknown;
    requirements?: unknown;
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

  const { applicationId, requirements } = parsed.data;
  if (!isValidUuid(applicationId)) {
    return errorResponse(
      req,
      "INVALID_APPLICATION_ID",
      "A valid UUID applicationId is required.",
      400,
    );
  }

  if (!Array.isArray(requirements) || requirements.length === 0) {
    return errorResponse(
      req,
      "INVALID_REQUIREMENTS",
      "requirements must be a non-empty array.",
      400,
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

  const nowIso = new Date().toISOString();
  const pendingUpdates: Array<{
    id: string;
    patch: {
      title: string;
      description: string;
      required_document_type: string;
      validation_rules: Record<string, unknown>;
      status: "confirmed" | "rejected";
      confirmed_at: string | null;
    };
  }> = [];

  // Phase 1: Validate every item and verify ownership via the user's RLS client
  // before issuing any service-role write.
  for (const rawItem of requirements.slice(0, 50)) {
    const item = rawItem as ConfirmRequirementEdit;
    if (!isValidUuid(item.id)) {
      return errorResponse(
        req,
        "INVALID_REQUIREMENT_ID",
        "Each requirement item must include a valid UUID id.",
        400,
      );
    }

    const status = item.status === "rejected" ? "rejected" : "confirmed";

    const { data: existing, error: findErr } = await authResult.context.supabase
      .from("application_requirements")
      .select(
        "id, application_id, user_id, source_document_id, code, title, description, required_document_type, validation_rules, source_reference",
      )
      .eq("id", item.id)
      .eq("application_id", applicationId)
      .eq("user_id", authResult.context.userId)
      .maybeSingle();

    if (findErr || !existing) {
      return errorResponse(
        req,
        "NOT_FOUND",
        "One or more application requirements were not found for this application.",
        404,
      );
    }

    const existingRow = existing as {
      id: string;
      code: string;
      title: string;
      description: string;
      required_document_type: string;
      validation_rules: Record<string, unknown>;
      source_document_id: string | null;
      source_reference: string | null;
    };

    const nextTitle = typeof item.title === "string" &&
        item.title.trim().length > 0
      ? item.title.trim().slice(0, 200)
      : existingRow.title;

    const nextDescription = typeof item.description === "string"
      ? item.description.trim().slice(0, 1000)
      : existingRow.description;

    const nextDocType = typeof item.requiredDocumentType === "string" &&
        item.requiredDocumentType.trim().length > 0
      ? toRequirementCode(item.requiredDocumentType, "unknown")
      : existingRow.required_document_type;

    const nextRules = item.validationRules !== undefined
      ? sanitizeValidationRules(item.validationRules)
      : existingRow.validation_rules;

    pendingUpdates.push({
      id: existingRow.id,
      patch: {
        title: nextTitle,
        description: nextDescription,
        required_document_type: nextDocType,
        validation_rules: nextRules,
        status,
        confirmed_at: status === "confirmed" ? nowIso : null,
      },
    });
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

  // Phase 2: Perform mutations through service_role scoped to verified owner & app.
  const updatedRows: Array<Record<string, unknown>> = [];
  for (const pending of pendingUpdates) {
    const { data: updated, error: updateErr } = await serviceClient
      .from("application_requirements")
      .update(pending.patch)
      .eq("id", pending.id)
      .eq("application_id", applicationId)
      .eq("user_id", authResult.context.userId)
      .select(
        "id, application_id, source_document_id, code, title, description, required_document_type, validation_rules, source_reference, status, confirmed_at, created_at, updated_at",
      )
      .single();

    if (updateErr || !updated) {
      return errorResponse(
        req,
        "UPDATE_FAILED",
        "Unable to save confirmed requirement updates.",
        500,
      );
    }

    updatedRows.push(updated as Record<string, unknown>);
  }

  const confirmedCount = updatedRows.filter((r) => r.status === "confirmed")
    .length;
  const rejectedCount = updatedRows.filter((r) => r.status === "rejected")
    .length;

  return jsonResponse(req, {
    applicationId,
    confirmedCount,
    rejectedCount,
    requirements: updatedRows,
  });
}
