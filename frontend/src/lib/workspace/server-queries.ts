import type {
  ApplicationRequirementDto,
  OverallReadiness,
  ScoreComponentDto,
  VerificationFindingDto,
} from "@/lib/api/edge-client";
import { createClient } from "@/lib/supabase/server";
import { isMigration0004MissingError } from "./findings-helpers";

export interface ApplicationTypeSummary {
  id: string;
  slug: string;
  name: string;
  description: string;
  is_active: boolean;
}

export interface ApplicationSummary {
  id: string;
  application_type_id: string;
  title: string;
  status: string;
  created_at: string;
  updated_at: string;
  application_type_name: string | null;
}

export interface SystemRequirementSummary {
  id: string;
  application_type_id: string;
  code: string;
  title: string;
  description: string;
  required_document_type: string;
  validation_rules: Record<string, unknown>;
  source_reference: string | null;
  source_verified_at: string | null;
}

export interface WorkspaceDocumentSummary {
  id: string;
  application_id: string;
  original_filename: string;
  storage_path: string;
  mime_type: string;
  file_size: number;
  document_type: string;
  processing_status: string;
  uploaded_at: string;
  latest_extraction?: {
    id: string;
    extraction_status: string;
    extraction_model: string;
    quality_status: "ok" | "low_quality" | "unreadable";
    quality_issues: string[];
    fields: Record<string, unknown>;
    created_at: string;
  } | null;
}

export interface VerificationRunSummary {
  id: string;
  application_id: string;
  status: string;
  overall_readiness: OverallReadiness;
  readiness_score: number | null;
  score_breakdown: {
    total?: number;
    max?: number;
    components?: ScoreComponentDto[];
  } | null;
  is_stale: boolean;
  invalidated_at: string | null;
  summary: string;
  created_at: string;
  completed_at: string | null;
}

export interface DashboardBootstrapData {
  applications: ApplicationSummary[];
  applicationTypes: ApplicationTypeSummary[];
  loadError: string | null;
}

export interface WorkspaceBootstrapData {
  application: ApplicationSummary;
  documents: WorkspaceDocumentSummary[];
  systemTemplates: SystemRequirementSummary[];
  applicationRequirements: ApplicationRequirementDto[];
  verificationRuns: VerificationRunSummary[];
  latestFindings: VerificationFindingDto[];
  migration0004Pending: boolean;
  loadError: string | null;
}

export async function loadDashboardData(
  userId: string,
): Promise<DashboardBootstrapData> {
  const supabase = await createClient();

  const [
    { data: typesData, error: typesErr },
    { data: appsData, error: appsErr },
  ] = await Promise.all([
    supabase
      .from("application_types")
      .select("id, slug, name, description, is_active")
      .eq("is_active", true)
      .order("name", { ascending: true }),
    supabase
      .from("applications")
      .select("id, application_type_id, title, status, created_at, updated_at")
      .eq("user_id", userId)
      .order("updated_at", { ascending: false }),
  ]);

  if (typesErr || appsErr) {
    return {
      applications: [],
      applicationTypes: (typesData ?? []) as ApplicationTypeSummary[],
      loadError:
        "Unable to load your applications from Supabase right now. Refresh or try again shortly.",
    };
  }

  const types = (typesData ?? []) as ApplicationTypeSummary[];
  const typeNameById = new Map(types.map((t) => [t.id, t.name]));

  const applications = ((appsData ?? []) as Array<{
    id: string;
    application_type_id: string;
    title: string;
    status: string;
    created_at: string;
    updated_at: string;
  }>).map((app) => ({
    ...app,
    application_type_name: typeNameById.get(app.application_type_id) ?? null,
  }));

  return {
    applications,
    applicationTypes: types,
    loadError: null,
  };
}

/**
 * Loads full workspace data for an owned application while remaining resilient
 * when migration `202612290004` has not been applied remotely yet.
 */
export async function loadApplicationWorkspaceData(
  userId: string,
  applicationId: string,
): Promise<WorkspaceBootstrapData | null> {
  const supabase = await createClient();

  const { data: appRow, error: appErr } = await supabase
    .from("applications")
    .select("id, application_type_id, title, status, created_at, updated_at")
    .eq("id", applicationId)
    .eq("user_id", userId)
    .maybeSingle();

  if (appErr || !appRow) {
    return null;
  }

  const typedApp = appRow as {
    id: string;
    application_type_id: string;
    title: string;
    status: string;
    created_at: string;
    updated_at: string;
  };

  const [
    { data: appTypeRow },
    { data: sysTplRows },
    { data: docRows },
  ] = await Promise.all([
    supabase
      .from("application_types")
      .select("name")
      .eq("id", typedApp.application_type_id)
      .maybeSingle(),
    supabase
      .from("requirement_templates")
      .select(
        "id, application_type_id, code, title, description, required_document_type, validation_rules, source_reference, source_verified_at",
      )
      .eq("application_type_id", typedApp.application_type_id)
      .eq("is_active", true)
      .order("title", { ascending: true }),
    supabase
      .from("documents")
      .select(
        "id, application_id, original_filename, storage_path, mime_type, file_size, document_type, processing_status, uploaded_at",
      )
      .eq("application_id", typedApp.id)
      .eq("user_id", userId)
      .order("uploaded_at", { ascending: false }),
  ]);

  const docs = (docRows ?? []) as WorkspaceDocumentSummary[];
  const docIds = docs.map((d) => d.id);

  if (docIds.length > 0) {
    const { data: extractionRows } = await supabase
      .from("extraction_results")
      .select(
        "id, document_id, extraction_status, extraction_model, extracted_data, created_at",
      )
      .in("document_id", docIds)
      .order("created_at", { ascending: false });

    const latestByDoc = new Map<
      string,
      WorkspaceDocumentSummary["latest_extraction"]
    >();

    for (
      const row of (extractionRows ?? []) as Array<{
        id: string;
        document_id: string;
        extraction_status: string;
        extraction_model: string;
        extracted_data: Record<string, unknown>;
        created_at: string;
      }>
    ) {
      if (!latestByDoc.has(row.document_id)) {
        const data = row.extracted_data ?? {};
        const qualityStatus = data.qualityStatus === "low_quality" ||
            data.qualityStatus === "unreadable"
          ? data.qualityStatus
          : "ok";
        const qualityIssues = Array.isArray(data.qualityIssues)
          ? data.qualityIssues.filter((x): x is string =>
            typeof x === "string"
          )
          : [];
        const fields = typeof data.fields === "object" &&
            data.fields !== null &&
            !Array.isArray(data.fields)
          ? (data.fields as Record<string, unknown>)
          : {};

        latestByDoc.set(row.document_id, {
          id: row.id,
          extraction_status: row.extraction_status,
          extraction_model: row.extraction_model,
          quality_status: qualityStatus,
          quality_issues: qualityIssues,
          fields,
          created_at: row.created_at,
        });
      }
    }

    for (const d of docs) {
      d.latest_extraction = latestByDoc.get(d.id) ?? null;
    }
  }

  // Probe 202612290004 tables/columns gracefully so unapplied remote migration
  // surfaces an informative banner instead of throwing.
  let migration0004Pending = false;
  let applicationRequirements: ApplicationRequirementDto[] = [];

  const { data: userReqs, error: userReqErr } = await supabase
    .from("application_requirements")
    .select(
      "id, application_id, source_document_id, code, title, description, required_document_type, validation_rules, source_reference, status, confirmed_at, created_at, updated_at",
    )
    .eq("application_id", typedApp.id)
    .eq("user_id", userId)
    .order("created_at", { ascending: true });

  if (userReqErr) {
    if (isMigration0004MissingError(userReqErr)) {
      migration0004Pending = true;
    }
  } else {
    applicationRequirements = (userReqs ?? []) as ApplicationRequirementDto[];
  }

  let verificationRuns: VerificationRunSummary[] = [];
  const { data: runsWith0004, error: runs0004Err } = await supabase
    .from("verification_runs")
    .select(
      "id, application_id, status, overall_readiness, readiness_score, score_breakdown, is_stale, invalidated_at, summary, created_at, completed_at",
    )
    .eq("application_id", typedApp.id)
    .eq("user_id", userId)
    .order("created_at", { ascending: false });

  if (runs0004Err) {
    if (isMigration0004MissingError(runs0004Err)) {
      migration0004Pending = true;
      const { data: baseRuns } = await supabase
        .from("verification_runs")
        .select(
          "id, application_id, status, overall_readiness, summary, created_at, completed_at",
        )
        .eq("application_id", typedApp.id)
        .eq("user_id", userId)
        .order("created_at", { ascending: false });

      verificationRuns = ((baseRuns ?? []) as Array<{
        id: string;
        application_id: string;
        status: string;
        overall_readiness: OverallReadiness;
        summary: string;
        created_at: string;
        completed_at: string | null;
      }>).map((r) => ({
        ...r,
        readiness_score: null,
        score_breakdown: null,
        is_stale: false,
        invalidated_at: null,
      }));
    }
  } else {
    verificationRuns = (runsWith0004 ?? []) as VerificationRunSummary[];
  }

  let latestFindings: VerificationFindingDto[] = [];
  const activeRun =
    verificationRuns.find((r) => !r.is_stale) ?? verificationRuns[0];

  if (activeRun) {
    const { data: findingsRows } = await supabase
      .from("verification_findings")
      .select(
        "id, verification_run_id, document_id, requirement_template_id, finding_type, severity, description, evidence, suggested_action, user_review_status, created_at",
      )
      .eq("verification_run_id", activeRun.id)
      .order("created_at", { ascending: true });

    latestFindings = (findingsRows ?? []) as VerificationFindingDto[];
  }

  return {
    application: {
      ...typedApp,
      application_type_name:
        (appTypeRow as { name?: string } | null)?.name ?? null,
    },
    documents: docs,
    systemTemplates: (sysTplRows ?? []) as SystemRequirementSummary[],
    applicationRequirements,
    verificationRuns,
    latestFindings,
    migration0004Pending,
    loadError: null,
  };
}
