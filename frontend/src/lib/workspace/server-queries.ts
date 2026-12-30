import type {
  ApplicationRequirementDto,
  OverallReadiness,
  ScoreComponentDto,
  SupportedDocumentMimeType,
  TemplateProvenanceStatus,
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
  /** Real backend-derived counts (omitted/null when unavailable — never fabricated). */
  document_count?: number | null;
  confirmed_requirement_count?: number | null;
  starter_template_count?: number | null;
  latest_readiness_score?: number | null;
  latest_overall_readiness?: OverallReadiness | null;
  latest_run_is_stale?: boolean | null;
  open_issue_count?: number | null;
  blocking_issue_count?: number | null;
  warning_issue_count?: number | null;
  info_issue_count?: number | null;
}

export interface SystemRequirementSummary {
  id: string;
  application_type_id: string;
  code: string;
  title: string;
  description: string;
  required_document_type: string;
  is_mandatory?: boolean;
  accepted_formats?: SupportedDocumentMimeType[];
  validity_guidance?: string | null;
  official_source_url?: string | null;
  obtain_instructions?: string;
  provenance_status?: TemplateProvenanceStatus;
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
  starterTemplates: SystemRequirementSummary[];
  migration0004Pending: boolean;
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
    { data: templatesData },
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
    supabase
      .from("requirement_templates")
      .select(
        "id, application_type_id, code, title, description, required_document_type, is_mandatory, accepted_formats, validity_guidance, official_source_url, obtain_instructions, provenance_status, validation_rules, source_reference, source_verified_at",
      )
      .eq("is_active", true)
      .order("title", { ascending: true }),
  ]);

  const starterTemplates = (templatesData ?? []) as SystemRequirementSummary[];

  if (typesErr || appsErr) {
    return {
      applications: [],
      applicationTypes: (typesData ?? []) as ApplicationTypeSummary[],
      starterTemplates,
      migration0004Pending: false,
      loadError:
        "Unable to load your applications from Supabase right now. Refresh or try again shortly.",
    };
  }

  const types = (typesData ?? []) as ApplicationTypeSummary[];
  const typeNameById = new Map(types.map((t) => [t.id, t.name]));
  const templateCountByType = new Map<string, number>();
  for (const tpl of starterTemplates) {
    templateCountByType.set(
      tpl.application_type_id,
      (templateCountByType.get(tpl.application_type_id) ?? 0) + 1,
    );
  }

  const rawApps = (appsData ?? []) as Array<{
    id: string;
    application_type_id: string;
    title: string;
    status: string;
    created_at: string;
    updated_at: string;
  }>;

  const appIds = rawApps.map((a) => a.id);
  const docCountByApp = new Map<string, number>();
  const confirmedCountByApp = new Map<string, number>();
  const latestCompletedRunByApp = new Map<
    string,
    {
      id: string;
      readiness_score: number | null;
      overall_readiness: OverallReadiness;
      is_stale: boolean;
    }
  >();
  const activeRunByApp = new Map<
    string,
    {
      id: string;
      readiness_score: number | null;
      overall_readiness: OverallReadiness;
      is_stale: boolean;
    }
  >();
  const openIssuesByRun = new Map<string, number>();
  const blockingIssuesByRun = new Map<string, number>();
  const warningIssuesByRun = new Map<string, number>();
  const infoIssuesByRun = new Map<string, number>();
  let migration0004Pending = false;

  if (appIds.length > 0) {
    const [{ data: docsRows }, reqsResult, runsResult] = await Promise.all([
      supabase
        .from("documents")
        .select("application_id")
        .eq("user_id", userId)
        .in("application_id", appIds),
      supabase
        .from("application_requirements")
        .select("application_id, status")
        .eq("user_id", userId)
        .in("application_id", appIds)
        .eq("status", "confirmed"),
      supabase
        .from("verification_runs")
        .select(
          "id, application_id, status, overall_readiness, readiness_score, is_stale, created_at",
        )
        .eq("user_id", userId)
        .in("application_id", appIds)
        .order("created_at", { ascending: false }),
    ]);

    for (const row of (docsRows ?? []) as Array<{ application_id: string }>) {
      docCountByApp.set(
        row.application_id,
        (docCountByApp.get(row.application_id) ?? 0) + 1,
      );
    }

    if (reqsResult.error) {
      if (isMigration0004MissingError(reqsResult.error)) {
        migration0004Pending = true;
      }
    } else {
      for (
        const row of (reqsResult.data ?? []) as Array<{
          application_id: string;
        }>
      ) {
        confirmedCountByApp.set(
          row.application_id,
          (confirmedCountByApp.get(row.application_id) ?? 0) + 1,
        );
      }
    }

    let runRows: Array<{
      id: string;
      application_id: string;
      status: string;
      overall_readiness: OverallReadiness;
      readiness_score: number | null;
      is_stale: boolean;
    }> = [];

    if (runsResult.error) {
      if (isMigration0004MissingError(runsResult.error)) {
        migration0004Pending = true;
        const { data: baseRuns } = await supabase
          .from("verification_runs")
          .select("id, application_id, status, overall_readiness, created_at")
          .eq("user_id", userId)
          .in("application_id", appIds)
          .order("created_at", { ascending: false });

        runRows = (
          (baseRuns ?? []) as Array<{
            id: string;
            application_id: string;
            status: string;
            overall_readiness: OverallReadiness;
          }>
        ).map((r) => ({
          ...r,
          readiness_score: null,
          is_stale: false,
        }));
      }
    } else {
      runRows = (runsResult.data ?? []) as typeof runRows;
    }

    for (const run of runRows) {
      if (run.status === "completed" && !latestCompletedRunByApp.has(run.application_id)) {
        latestCompletedRunByApp.set(run.application_id, {
          id: run.id,
          readiness_score: run.readiness_score,
          overall_readiness: run.overall_readiness,
          is_stale: run.is_stale,
        });
      }
      if (
        !run.is_stale &&
        run.status === "completed" &&
        !activeRunByApp.has(run.application_id)
      ) {
        activeRunByApp.set(run.application_id, {
          id: run.id,
          readiness_score: run.readiness_score,
          overall_readiness: run.overall_readiness,
          is_stale: false,
        });
      }
    }

    const activeRunIds = [...activeRunByApp.values()].map((r) => r.id);
    if (activeRunIds.length > 0) {
      const { data: findingsRows } = await supabase
        .from("verification_findings")
        .select("verification_run_id, severity, user_review_status")
        .in("verification_run_id", activeRunIds);

      for (
        const f of (findingsRows ?? []) as Array<{
          verification_run_id: string;
          severity: string;
          user_review_status: string;
        }>
      ) {
        const unresolved =
          f.user_review_status !== "resolved" &&
          f.user_review_status !== "dismissed";
        if (!unresolved) {
          continue;
        }
        if (f.severity === "critical" || f.severity === "error") {
          blockingIssuesByRun.set(
            f.verification_run_id,
            (blockingIssuesByRun.get(f.verification_run_id) ?? 0) + 1,
          );
          openIssuesByRun.set(
            f.verification_run_id,
            (openIssuesByRun.get(f.verification_run_id) ?? 0) + 1,
          );
        } else if (f.severity === "warning") {
          warningIssuesByRun.set(
            f.verification_run_id,
            (warningIssuesByRun.get(f.verification_run_id) ?? 0) + 1,
          );
          openIssuesByRun.set(
            f.verification_run_id,
            (openIssuesByRun.get(f.verification_run_id) ?? 0) + 1,
          );
        } else if (f.severity === "info") {
          infoIssuesByRun.set(
            f.verification_run_id,
            (infoIssuesByRun.get(f.verification_run_id) ?? 0) + 1,
          );
        }
      }
    }
  }

  const applications: ApplicationSummary[] = rawApps.map((app) => {
    const activeRun = activeRunByApp.get(app.id) ?? null;
    const latestRun = latestCompletedRunByApp.get(app.id) ?? null;
    return {
      ...app,
      application_type_name: typeNameById.get(app.application_type_id) ?? null,
      document_count: docCountByApp.get(app.id) ?? 0,
      confirmed_requirement_count: migration0004Pending
        ? null
        : (confirmedCountByApp.get(app.id) ?? 0),
      starter_template_count: templateCountByType.get(app.application_type_id) ?? 0,
      latest_readiness_score: activeRun?.readiness_score ?? null,
      latest_overall_readiness: activeRun?.overall_readiness ?? null,
      latest_run_is_stale: latestRun ? latestRun.is_stale : null,
      open_issue_count: activeRun
        ? (openIssuesByRun.get(activeRun.id) ?? 0)
        : null,
      blocking_issue_count: activeRun
        ? (blockingIssuesByRun.get(activeRun.id) ?? 0)
        : null,
      warning_issue_count: activeRun
        ? (warningIssuesByRun.get(activeRun.id) ?? 0)
        : null,
      info_issue_count: activeRun
        ? (infoIssuesByRun.get(activeRun.id) ?? 0)
        : null,
    };
  });

  return {
    applications,
    applicationTypes: types,
    starterTemplates,
    migration0004Pending,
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
        "id, application_type_id, code, title, description, required_document_type, is_mandatory, accepted_formats, validity_guidance, official_source_url, obtain_instructions, provenance_status, validation_rules, source_reference, source_verified_at",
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
      "id, application_id, source_document_id, code, title, description, required_document_type, is_mandatory, accepted_formats, validity_guidance, official_source_url, obtain_instructions, provenance_status, validation_rules, source_reference, status, confirmed_at, created_at, updated_at",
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
