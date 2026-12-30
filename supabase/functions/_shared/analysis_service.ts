import type { SupabaseClient } from "@supabase/supabase-js";
import type { ApplicationStatus, ReadinessScoreBreakdown } from "./types.ts";
import type { AuthenticatedContext } from "./auth.ts";
import {
  type PipelineDeps,
  processOwnedDocument,
} from "./extraction_pipeline.ts";
import { computeDeterministicReadinessScore } from "./scoring.ts";
import { assertOwnedApplication } from "./service_client.ts";
import {
  type AuthoritativeRequirement,
  evaluateApplicationVerification,
  type VerifiableDocument,
} from "./verification_rules.ts";

export interface AnalysisExecutionOptions {
  applicationId: string;
  documentIds?: string[];
  forceReextract?: boolean;
  invalidatePreviousRuns?: boolean;
  todayIso?: string;
}

export interface AnalysisExecutionResult {
  verificationRunId: string;
  applicationId: string;
  status: "completed";
  overallReadiness: string;
  readinessScore: ReadinessScoreBreakdown;
  summary: string;
  disclaimer: string;
  findings: Array<Record<string, unknown>>;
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

function mapReadinessToApplicationStatus(
  readiness: string,
): ApplicationStatus {
  if (readiness === "ready") {
    return "ready";
  }
  if (readiness === "needs_attention" || readiness === "not_ready") {
    return "needs_attention";
  }
  return "collecting_documents";
}

/**
 * Shared application-level analysis & revalidation pipeline.
 * - Verifies ownership via caller's RLS client.
 * - Reuses existing valid `extraction_results` unless missing or `forceReextract`.
 * - Evaluates ONLY confirmed `application_requirements` + active `requirement_templates`.
 * - Computes deterministic rules & score, persists a new historical `verification_runs`
 *   row (marking older runs stale if requested without deleting history).
 */
export async function runApplicationAnalysis(
  authContext: AuthenticatedContext,
  options: AnalysisExecutionOptions,
  serviceClient: SupabaseClient,
  deps: PipelineDeps = {},
): Promise<AnalysisExecutionResult> {
  const app = await assertOwnedApplication(authContext, options.applicationId);

  // 1. Load authoritative requirements (confirmed user requirements + active system templates)
  const [
    { data: userReqs, error: userReqErr },
    { data: sysReqs, error: sysErr },
  ] = await Promise.all([
    authContext.supabase
      .from("application_requirements")
      .select(
        "id, code, title, required_document_type, validation_rules, status",
      )
      .eq("application_id", app.id)
      .eq("user_id", authContext.userId),
    authContext.supabase
      .from("requirement_templates")
      .select("id, code, title, required_document_type, validation_rules")
      .eq("application_type_id", app.application_type_id)
      .eq("is_active", true),
  ]);

  if (userReqErr || sysErr) {
    throw new Error("Unable to load application requirements.");
  }

  const typedUserReqs = (userReqs ?? []) as Array<{
    id: string;
    code: string;
    title: string;
    required_document_type: string;
    validation_rules: Record<string, unknown>;
    status: "proposed" | "confirmed" | "rejected";
  }>;

  const typedSysReqs = (sysReqs ?? []) as Array<{
    id: string;
    code: string;
    title: string;
    required_document_type: string;
    validation_rules: Record<string, unknown>;
  }>;

  const confirmedUserReqs: AuthoritativeRequirement[] = typedUserReqs
    .filter((r) => r.status === "confirmed")
    .map((r) => ({
      id: r.id,
      source: "application_requirement",
      code: r.code,
      title: r.title,
      requiredDocumentType: r.required_document_type,
      validationRules: r.validation_rules ?? {},
      status: r.status,
    }));

  const activeSysReqs: AuthoritativeRequirement[] = typedSysReqs.map((r) => ({
    id: r.id,
    source: "system_template",
    code: r.code,
    title: r.title,
    requiredDocumentType: r.required_document_type,
    validationRules: r.validation_rules ?? {},
  }));

  const authoritativeRequirements = [
    ...confirmedUserReqs,
    ...activeSysReqs,
  ];

  if (authoritativeRequirements.length === 0) {
    const hasProposed = typedUserReqs.some((r) => r.status === "proposed");
    throw new Error(
      hasProposed
        ? "UNCONFIRMED_REQUIREMENTS_PENDING"
        : "NO_CONFIRMED_REQUIREMENTS",
    );
  }

  // 2. Load owned documents for this application
  const { data: docRows, error: docsErr } = await authContext.supabase
    .from("documents")
    .select(
      "id, document_type, processing_status, uploaded_at, mime_type, file_size, storage_path",
    )
    .eq("application_id", app.id)
    .eq("user_id", authContext.userId)
    .order("uploaded_at", { ascending: true });

  if (docsErr) {
    throw new Error("Unable to load application documents.");
  }

  const allDocs = (docRows ?? []) as Array<{
    id: string;
    document_type: string;
    processing_status: string;
    uploaded_at: string;
  }>;

  const targetFilter = options.documentIds && options.documentIds.length > 0
    ? new Set(options.documentIds)
    : null;
  const scopedDocs = targetFilter
    ? allDocs.filter((d) => targetFilter.has(d.id))
    : allDocs;

  // 3. Load latest extraction_results for scoped documents
  const docIds = scopedDocs.map((d) => d.id);
  const latestExtractionByDoc = new Map<
    string,
    {
      extraction_status: "pending" | "processing" | "succeeded" | "failed";
      extracted_data: Record<string, unknown>;
    }
  >();

  if (docIds.length > 0) {
    const { data: extractionRows } = await authContext.supabase
      .from("extraction_results")
      .select("document_id, extraction_status, extracted_data, created_at")
      .in("document_id", docIds)
      .order("created_at", { ascending: false });

    for (
      const row of (extractionRows ?? []) as Array<{
        document_id: string;
        extraction_status: "pending" | "processing" | "succeeded" | "failed";
        extracted_data: Record<string, unknown>;
      }>
    ) {
      if (!latestExtractionByDoc.has(row.document_id)) {
        latestExtractionByDoc.set(row.document_id, row);
      }
    }
  }

  // 4. Process only missing, failed, or force-reextracted documents
  let reusedExtractions = 0;
  let reprocessedDocuments = 0;
  const verifiableDocs: VerifiableDocument[] = [];
  const documentStatuses: AnalysisExecutionResult["documentStatuses"] = [];

  for (const doc of scopedDocs) {
    const existing = latestExtractionByDoc.get(doc.id);
    const hasValidExisting = !options.forceReextract &&
      existing?.extraction_status === "succeeded" &&
      doc.processing_status === "extracted";

    if (hasValidExisting && existing) {
      reusedExtractions++;
      const data = existing.extracted_data ?? {};
      const qualityStatus = data.qualityStatus === "low_quality" ||
          data.qualityStatus === "unreadable"
        ? data.qualityStatus
        : "ok";
      const qualityIssues = Array.isArray(data.qualityIssues)
        ? data.qualityIssues.filter((x): x is string => typeof x === "string")
        : [];
      const fields = typeof data.fields === "object" && data.fields !== null &&
          !Array.isArray(data.fields)
        ? (data.fields as Record<string, unknown>)
        : {};

      verifiableDocs.push({
        id: doc.id,
        documentType: doc.document_type,
        processingStatus: doc.processing_status,
        uploadedAt: doc.uploaded_at,
        extractionStatus: "succeeded",
        qualityStatus,
        qualityIssues,
        extractedFields: fields,
      });
      documentStatuses.push({
        documentId: doc.id,
        documentType: doc.document_type,
        processingStatus: doc.processing_status,
        extractionStatus: "succeeded",
      });
      continue;
    }

    // Run extraction for unextracted/stale/failed documents
    try {
      reprocessedDocuments++;
      const processed = await processOwnedDocument(
        authContext,
        doc.id,
        { persistExtractionResult: true },
        serviceClient,
        deps,
      );
      verifiableDocs.push({
        id: doc.id,
        documentType: processed.document.document_type,
        processingStatus: processed.document.processing_status,
        uploadedAt: doc.uploaded_at,
        extractionStatus: "succeeded",
        qualityStatus: processed.result.qualityStatus,
        qualityIssues: processed.result.qualityIssues,
        extractedFields: processed.result.extractedFields,
      });
      documentStatuses.push({
        documentId: doc.id,
        documentType: processed.document.document_type,
        processingStatus: processed.document.processing_status,
        extractionStatus: "succeeded",
      });
    } catch {
      verifiableDocs.push({
        id: doc.id,
        documentType: doc.document_type,
        processingStatus: "failed",
        uploadedAt: doc.uploaded_at,
        extractionStatus: "failed",
        qualityStatus: "unreadable",
        qualityIssues: ["Document extraction failed"],
        extractedFields: {},
      });
      documentStatuses.push({
        documentId: doc.id,
        documentType: doc.document_type,
        processingStatus: "failed",
        extractionStatus: "failed",
      });
    }
  }

  // 5. Deterministic verification & readiness scoring
  const todayIso = options.todayIso ?? new Date().toISOString().slice(0, 10);
  const evaluation = evaluateApplicationVerification({
    requirements: authoritativeRequirements,
    documents: verifiableDocs,
    todayIso,
  });
  const readinessScore = computeDeterministicReadinessScore(evaluation.metrics);

  const summary =
    `Score ${readinessScore.total}/100 (${evaluation.overallReadiness}): ` +
    `${evaluation.metrics.satisfiedRequirements}/${evaluation.metrics.totalRequirements} requirements satisfied, ` +
    `${evaluation.findings.length} finding(s) recorded.`;

  const nowIso = new Date().toISOString();

  // 6. Persist new verification run first (explicit created_at = completed_at = nowIso
  // avoids Postgres DEFAULT now() > completed_at constraint violations).
  const { data: runRow, error: runInsertErr } = await serviceClient
    .from("verification_runs")
    .insert({
      application_id: app.id,
      user_id: authContext.userId,
      status: "completed",
      overall_readiness: evaluation.overallReadiness,
      readiness_score: readinessScore.total,
      score_breakdown: readinessScore,
      is_stale: false,
      summary,
      created_at: nowIso,
      completed_at: nowIso,
    })
    .select("id")
    .single();

  if (runInsertErr || !runRow) {
    throw new Error("Failed to persist verification run.");
  }

  const verificationRunId = (runRow as { id: string }).id;

  let persistedFindings: Array<Record<string, unknown>> = [];
  if (evaluation.findings.length > 0) {
    const findingRows = evaluation.findings.map((f) => ({
      verification_run_id: verificationRunId,
      document_id: f.documentId,
      requirement_template_id: f.requirementTemplateId,
      finding_type: f.findingType,
      severity: f.severity,
      description: f.description,
      evidence: f.evidence,
      suggested_action: f.suggestedAction,
      user_review_status: "pending",
    }));

    const { data: insertedFindings, error: findingsErr } = await serviceClient
      .from("verification_findings")
      .insert(findingRows)
      .select(
        "id, verification_run_id, document_id, requirement_template_id, finding_type, severity, description, evidence, suggested_action, user_review_status, created_at",
      );

    if (findingsErr) {
      // Compensating update so partial run is never left marked completed without findings.
      await serviceClient
        .from("verification_runs")
        .update({ status: "failed", is_stale: true, invalidated_at: nowIso })
        .eq("id", verificationRunId)
        .eq("user_id", authContext.userId);
      throw new Error("Failed to persist verification findings.");
    }
    persistedFindings = (insertedFindings ?? []) as Array<
      Record<string, unknown>
    >;
  }

  // 7. Mark previous runs stale only after the new run & findings succeed,
  // preserving full run history while avoiding orphaned stale state on failures.
  let invalidatedRunCount = 0;
  if (options.invalidatePreviousRuns) {
    const { data: invalidatedRows } = await serviceClient
      .from("verification_runs")
      .update({ is_stale: true, invalidated_at: nowIso })
      .eq("application_id", app.id)
      .eq("user_id", authContext.userId)
      .eq("is_stale", false)
      .neq("id", verificationRunId)
      .select("id");

    invalidatedRunCount = (invalidatedRows ?? []).length;
  }

  await serviceClient
    .from("applications")
    .update({
      status: mapReadinessToApplicationStatus(evaluation.overallReadiness),
    })
    .eq("id", app.id)
    .eq("user_id", authContext.userId);

  return {
    verificationRunId,
    applicationId: app.id,
    status: "completed",
    overallReadiness: evaluation.overallReadiness,
    readinessScore,
    summary,
    disclaimer:
      "Informational readiness check only; SUBMITSAFE does not guarantee official acceptance or legal validity.",
    findings: persistedFindings,
    documentStatuses,
    reusedExtractions,
    reprocessedDocuments,
    invalidatedRunCount,
  };
}
