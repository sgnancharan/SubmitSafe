import type { SupabaseClient } from "@supabase/supabase-js";
import { type AuthResult, requireAuthenticatedUser } from "../_shared/auth.ts";
import { handleCorsPreflight } from "../_shared/cors.ts";
import { errorResponse, jsonResponse } from "../_shared/response.ts";
import {
  assertOwnedApplication,
  createServiceRoleClient,
} from "../_shared/service_client.ts";
import {
  DEFAULT_ACCEPTED_FORMATS,
  isValidUuid,
  parseJsonBody,
  toRequirementCode,
  validateExplicitAcceptedFormats,
} from "../_shared/validation.ts";
import type { ApplicationRequirementProvenanceStatus } from "../_shared/types.ts";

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
  isMandatory?: unknown;
  acceptedFormats?: unknown;
  validityGuidance?: unknown;
  obtainInstructions?: unknown;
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

function areJsonValuesEqual(a: unknown, b: unknown): boolean {
  if (a === b) {
    return true;
  }
  if (typeof a !== typeof b || a === null || b === null) {
    return false;
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) {
      return false;
    }
    return a.every((val, idx) => areJsonValuesEqual(val, b[idx]));
  }
  if (typeof a === "object" && typeof b === "object") {
    const objA = a as Record<string, unknown>;
    const objB = b as Record<string, unknown>;
    const keysA = Object.keys(objA);
    const keysB = Object.keys(objB);
    if (keysA.length !== keysB.length) {
      return false;
    }
    return keysA.every((key) =>
      Object.prototype.hasOwnProperty.call(objB, key) &&
      areJsonValuesEqual(objA[key], objB[key])
    );
  }
  return false;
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
          "id, application_type_id, code, title, description, required_document_type, is_mandatory, accepted_formats, validity_guidance, official_source_url, obtain_instructions, provenance_status, validation_rules, source_reference, source_verified_at, is_active, created_at",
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
          "id, application_id, source_document_id, code, title, description, required_document_type, is_mandatory, accepted_formats, validity_guidance, official_source_url, obtain_instructions, provenance_status, validation_rules, source_reference, status, confirmed_at, created_at, updated_at",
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
  const pendingOperations: Array<{
    existingRow: Record<string, unknown>;
    rowChanged: boolean;
    invalidatesRuns: boolean;
    patch: {
      title: string;
      description: string;
      required_document_type: string;
      is_mandatory: boolean;
      accepted_formats: string[];
      validity_guidance: string | null;
      obtain_instructions: string;
      provenance_status: ApplicationRequirementProvenanceStatus;
      validation_rules: Record<string, unknown>;
      status: "confirmed" | "rejected";
      confirmed_at: string | null;
    };
  }> = [];

  // Phase 1: Validate every item and verify ownership via the user's RLS client
  // before issuing any service-role write.
  for (const rawItem of requirements.slice(0, 50)) {
    if (
      typeof rawItem !== "object" || rawItem === null || Array.isArray(rawItem)
    ) {
      return errorResponse(
        req,
        "INVALID_REQUIREMENTS",
        "Each requirement item must be a JSON object.",
        400,
      );
    }

    const item = rawItem as ConfirmRequirementEdit;
    if (!isValidUuid(item.id)) {
      return errorResponse(
        req,
        "INVALID_REQUIREMENT_ID",
        "Each requirement item must include a valid UUID id.",
        400,
      );
    }

    if (item.status !== "confirmed" && item.status !== "rejected") {
      return errorResponse(
        req,
        "INVALID_REQUIREMENT_STATUS",
        "Each requirement status must be explicitly 'confirmed' or 'rejected'.",
        400,
      );
    }

    const status = item.status;

    const { data: existing, error: findErr } = await authResult.context.supabase
      .from("application_requirements")
      .select(
        "id, application_id, user_id, source_document_id, code, title, description, required_document_type, is_mandatory, accepted_formats, validity_guidance, official_source_url, obtain_instructions, provenance_status, validation_rules, source_reference, status, confirmed_at, created_at, updated_at",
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
      is_mandatory?: boolean;
      accepted_formats?: string[];
      validity_guidance?: string | null;
      official_source_url?: string | null;
      obtain_instructions?: string;
      provenance_status?: ApplicationRequirementProvenanceStatus;
      validation_rules: Record<string, unknown>;
      source_document_id: string | null;
      source_reference: string | null;
      status: "proposed" | "confirmed" | "rejected";
      confirmed_at: string | null;
    };

    const existingIsMandatory = existingRow.is_mandatory !== false;
    const existingAcceptedFormats =
      Array.isArray(existingRow.accepted_formats) &&
        existingRow.accepted_formats.length > 0
        ? existingRow.accepted_formats
        : [...DEFAULT_ACCEPTED_FORMATS];
    const existingValidityGuidance =
      typeof existingRow.validity_guidance === "string" &&
        existingRow.validity_guidance.trim().length > 0
        ? existingRow.validity_guidance.trim()
        : null;
    const existingObtainInstructions =
      typeof existingRow.obtain_instructions === "string"
        ? existingRow.obtain_instructions
        : "";

    let nextIsMandatory = existingIsMandatory;
    if (item.isMandatory !== undefined) {
      if (typeof item.isMandatory !== "boolean") {
        return errorResponse(
          req,
          "INVALID_REQUIREMENTS",
          "isMandatory must be a boolean when provided.",
          400,
        );
      }
      nextIsMandatory = item.isMandatory;
    }

    let nextAcceptedFormats = existingAcceptedFormats;
    if (item.acceptedFormats !== undefined) {
      const validatedFormats = validateExplicitAcceptedFormats(
        item.acceptedFormats,
      );
      if (!validatedFormats) {
        return errorResponse(
          req,
          "INVALID_ACCEPTED_FORMATS",
          "acceptedFormats must be a non-empty array of supported MIME types (application/pdf, image/jpeg, image/png, image/webp).",
          400,
        );
      }
      nextAcceptedFormats = validatedFormats;
    }

    let nextValidityGuidance = existingValidityGuidance;
    if (item.validityGuidance !== undefined) {
      if (item.validityGuidance === null) {
        nextValidityGuidance = null;
      } else if (typeof item.validityGuidance === "string") {
        const trimmed = item.validityGuidance.trim().slice(0, 500);
        nextValidityGuidance = trimmed.length > 0 ? trimmed : null;
      } else {
        return errorResponse(
          req,
          "INVALID_REQUIREMENTS",
          "validityGuidance must be a string or null when provided.",
          400,
        );
      }
    }

    let nextObtainInstructions = existingObtainInstructions;
    if (item.obtainInstructions !== undefined) {
      if (typeof item.obtainInstructions !== "string") {
        return errorResponse(
          req,
          "INVALID_REQUIREMENTS",
          "obtainInstructions must be a string when provided.",
          400,
        );
      }
      nextObtainInstructions = item.obtainInstructions.trim().slice(0, 1000);
    }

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

    const statusChanged = existingRow.status !== status;
    const titleChanged = nextTitle !== existingRow.title;
    const descriptionChanged = nextDescription !== existingRow.description;
    const docTypeChanged = nextDocType !== existingRow.required_document_type;
    const mandatoryChanged = nextIsMandatory !== existingIsMandatory;
    const formatsChanged = !areJsonValuesEqual(
      nextAcceptedFormats,
      existingAcceptedFormats,
    );
    const validityChanged = nextValidityGuidance !== existingValidityGuidance;
    const instructionsChanged =
      nextObtainInstructions !== existingObtainInstructions;
    const rulesChanged = !areJsonValuesEqual(
      nextRules,
      existingRow.validation_rules,
    );

    const existingProvenanceStatus: ApplicationRequirementProvenanceStatus =
      existingRow.provenance_status ??
        (existingRow.status === "confirmed"
          ? "user_confirmed"
          : existingRow.status === "rejected"
          ? "rejected"
          : "ai_proposed");

    const contentEdited = titleChanged ||
      descriptionChanged ||
      docTypeChanged ||
      mandatoryChanged ||
      formatsChanged ||
      validityChanged ||
      instructionsChanged ||
      rulesChanged;

    // Never allow client edits or unverified URLs to acquire or retain
    // `verified_official`; only an unchanged DB row already verified by a
    // trusted server process retains `verified_official`.
    const nextProvenanceStatus: ApplicationRequirementProvenanceStatus =
      status === "rejected"
        ? "rejected"
        : existingProvenanceStatus === "verified_official" &&
            typeof existingRow.official_source_url === "string" &&
            existingRow.official_source_url.length > 0 &&
            !contentEdited
        ? "verified_official"
        : "user_confirmed";

    const provenanceChanged = existingProvenanceStatus !== nextProvenanceStatus;

    const rowChanged = statusChanged ||
      titleChanged ||
      descriptionChanged ||
      docTypeChanged ||
      mandatoryChanged ||
      formatsChanged ||
      validityChanged ||
      instructionsChanged ||
      rulesChanged ||
      provenanceChanged;

    const invalidatesRuns = (statusChanged &&
      (existingRow.status === "confirmed" || status === "confirmed")) ||
      (status === "confirmed" &&
        (docTypeChanged ||
          rulesChanged ||
          titleChanged ||
          mandatoryChanged ||
          formatsChanged));

    const nextConfirmedAt = status === "confirmed"
      ? (existingRow.status === "confirmed" && !rowChanged &&
          existingRow.confirmed_at
        ? existingRow.confirmed_at
        : nowIso)
      : null;

    pendingOperations.push({
      existingRow: existing as Record<string, unknown>,
      rowChanged,
      invalidatesRuns,
      patch: {
        title: nextTitle,
        description: nextDescription,
        required_document_type: nextDocType,
        is_mandatory: nextIsMandatory,
        accepted_formats: nextAcceptedFormats,
        validity_guidance: nextValidityGuidance,
        obtain_instructions: nextObtainInstructions,
        provenance_status: nextProvenanceStatus,
        validation_rules: nextRules,
        status,
        confirmed_at: nextConfirmedAt,
      },
    });
  }

  const anyRowChanges = pendingOperations.some((op) => op.rowChanged);
  const anyInvalidatesRuns = pendingOperations.some((op) => op.invalidatesRuns);

  let serviceClient: SupabaseClient | null = null;
  if (anyRowChanges || anyInvalidatesRuns) {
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
  }

  // Phase 2: Perform mutations through service_role scoped to verified owner & app.
  const updatedRows: Array<Record<string, unknown>> = [];
  for (const op of pendingOperations) {
    if (!op.rowChanged) {
      updatedRows.push(op.existingRow);
      continue;
    }

    const { data: updated, error: updateErr } = await serviceClient!
      .from("application_requirements")
      .update(op.patch)
      .eq("id", String(op.existingRow.id))
      .eq("application_id", applicationId)
      .eq("user_id", authResult.context.userId)
      .select(
        "id, application_id, source_document_id, code, title, description, required_document_type, is_mandatory, accepted_formats, validity_guidance, official_source_url, obtain_instructions, provenance_status, validation_rules, source_reference, status, confirmed_at, created_at, updated_at",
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

  let invalidatedRunCount = 0;
  if (anyInvalidatesRuns && serviceClient) {
    const { data: invalidatedRows } = await serviceClient
      .from("verification_runs")
      .update({ is_stale: true, invalidated_at: nowIso })
      .eq("application_id", applicationId)
      .eq("user_id", authResult.context.userId)
      .eq("is_stale", false)
      .select("id");

    invalidatedRunCount = (invalidatedRows ?? []).length;

    if (invalidatedRunCount > 0) {
      await serviceClient
        .from("applications")
        .update({ status: "collecting_documents" })
        .eq("id", applicationId)
        .eq("user_id", authResult.context.userId);
    }
  }

  const confirmedCount = updatedRows.filter((r) => r.status === "confirmed")
    .length;
  const rejectedCount = updatedRows.filter((r) => r.status === "rejected")
    .length;

  return jsonResponse(req, {
    applicationId,
    confirmedCount,
    rejectedCount,
    invalidatedRunCount,
    requirements: updatedRows,
  });
}
