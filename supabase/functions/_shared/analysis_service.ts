import type { SupabaseClient } from "@supabase/supabase-js";
import type { ApplicationStatus, ReadinessScoreBreakdown } from "./types.ts";
import {
  acquireApplicationAnalysisLock,
  AnalysisInProgressError,
  persistFencedVerificationRun,
  releaseApplicationAnalysisLock,
  renewApplicationAnalysisLock,
  StaleAnalysisLockError,
} from "./analysis_lock.ts";
import type { AuthenticatedContext } from "./auth.ts";
import {
  isDocumentProcessingActive,
  type PipelineDeps,
  processOwnedDocument,
  StaleExtractionLockError,
} from "./extraction_pipeline.ts";
import {
  computeDeterministicReadinessScore,
  computeUnifiedScoreSummary,
  type UnifiedReadinessScoreSummary,
} from "./scoring.ts";
import { assertOwnedApplication } from "./service_client.ts";
import {
  type AuthoritativeRequirement,
  evaluateApplicationVerification,
  type VerifiableDocument,
} from "./verification_rules.ts";

export const DEFAULT_ANALYSIS_EXECUTION_BUDGET_MS = 95_000;
export const DEFAULT_MIN_EXTRACTION_BUDGET_MS = 35_000;
export const DEFAULT_MAX_EXTRACTIONS_PER_RUN = 2;

export interface AnalysisContinuationDetails {
  applicationId: string;
  processedCount: number;
  reusedCount: number;
  remainingDocumentIds: string[];
  totalDocuments: number;
}

export class AnalysisContinuationRequiredError extends Error {
  readonly details: AnalysisContinuationDetails;

  constructor(details: AnalysisContinuationDetails) {
    super("ANALYSIS_CONTINUATION_REQUIRED");
    this.name = "AnalysisContinuationRequiredError";
    this.details = details;
  }
}

export interface AnalysisExecutionOptions {
  applicationId: string;
  documentIds?: string[];
  forceReextract?: boolean;
  invalidatePreviousRuns?: boolean;
  todayIso?: string;
  lockLeaseSeconds?: number;
  executionBudgetMs?: number;
  minExtractionBudgetMs?: number;
  maxExtractionsPerRun?: number;
  nowMs?: () => number;
}

export interface AnalysisExecutionResult {
  verificationRunId: string;
  applicationId: string;
  status: "completed";
  overallReadiness: string;
  readinessScore: ReadinessScoreBreakdown;
  unifiedReadiness?: UnifiedReadinessScoreSummary;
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

  const lockAttempt = await acquireApplicationAnalysisLock(serviceClient, {
    applicationId: app.id,
    userId: authContext.userId,
    leaseSeconds: options.lockLeaseSeconds,
  });
  if (!lockAttempt.acquired) {
    throw new AnalysisInProgressError(lockAttempt.expiresAt);
  }

  const lock = lockAttempt.lock;
  try {
    // 1. Load authoritative requirements (confirmed user requirements + active system templates)
    const [
      { data: userReqs, error: userReqErr },
      { data: sysReqs, error: sysErr },
    ] = await Promise.all([
      authContext.supabase
        .from("application_requirements")
        .select(
          "id, code, title, required_document_type, is_mandatory, accepted_formats, validation_rules, status",
        )
        .eq("application_id", app.id)
        .eq("user_id", authContext.userId),
      authContext.supabase
        .from("requirement_templates")
        .select(
          "id, code, title, required_document_type, is_mandatory, accepted_formats, provenance_status, official_source_url, source_verified_at, validation_rules",
        )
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
      is_mandatory?: boolean;
      accepted_formats?: string[];
      validation_rules: Record<string, unknown>;
      status: "proposed" | "confirmed" | "rejected";
    }>;

    const typedSysReqs = (sysReqs ?? []) as Array<{
      id: string;
      code: string;
      title: string;
      required_document_type: string;
      is_mandatory?: boolean;
      accepted_formats?: string[];
      provenance_status?: "verified_official" | "starter_unverified";
      official_source_url?: string | null;
      source_verified_at?: string | null;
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
        isMandatory: r.is_mandatory !== false,
        acceptedFormats: Array.isArray(r.accepted_formats)
          ? r.accepted_formats
          : undefined,
        validationRules: r.validation_rules ?? {},
        status: r.status,
      }));

    // Starter templates (`starter_unverified`) are unverified guidance only;
    // only templates verified by a trusted catalog process (`verified_official`
    // with official URL + verification timestamp) enter deterministic checks.
    const activeSysReqs: AuthoritativeRequirement[] = typedSysReqs
      .filter((r) =>
        r.provenance_status === "verified_official" &&
        typeof r.official_source_url === "string" &&
        r.official_source_url.startsWith("https://") &&
        typeof r.source_verified_at === "string" &&
        r.source_verified_at.length > 0
      )
      .map((r) => ({
        id: r.id,
        source: "system_template",
        code: r.code,
        title: r.title,
        requiredDocumentType: r.required_document_type,
        isMandatory: r.is_mandatory !== false,
        acceptedFormats: Array.isArray(r.accepted_formats)
          ? r.accepted_formats
          : undefined,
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

    // 2. Load active owned documents for this application.
    // Gracefully fall back if migration 202612310014 (`is_active`) is not yet applied remotely.
    let docRows: unknown[] | null = null;
    let docsErr: { message?: string; code?: string } | null = null;

    const withActiveRes = await authContext.supabase
      .from("documents")
      .select(
        "id, document_type, processing_status, uploaded_at, mime_type, file_size, storage_path, processing_started_at, is_active",
      )
      .eq("application_id", app.id)
      .eq("user_id", authContext.userId)
      .order("uploaded_at", { ascending: true });

    if (
      withActiveRes.error &&
      (withActiveRes.error.code === "42703" ||
        /is_active.*does not exist/i.test(withActiveRes.error.message ?? ""))
    ) {
      const baseRes = await authContext.supabase
        .from("documents")
        .select(
          "id, document_type, processing_status, uploaded_at, mime_type, file_size, storage_path, processing_started_at",
        )
        .eq("application_id", app.id)
        .eq("user_id", authContext.userId)
        .order("uploaded_at", { ascending: true });
      docRows = baseRes.data;
      docsErr = baseRes.error;
    } else {
      docRows = withActiveRes.data;
      docsErr = withActiveRes.error;
    }

    if (docsErr) {
      throw new Error("Unable to load application documents.");
    }

    const allDocs = ((docRows ?? []) as Array<{
      id: string;
      document_type: string;
      mime_type?: string;
      processing_status: string;
      uploaded_at: string;
      processing_started_at?: string | null;
      is_active?: boolean | null;
    }>).filter((doc) => doc.is_active !== false);

    if (options.documentIds !== undefined) {
      if (options.documentIds.length === 0) {
        throw new Error("EMPTY_DOCUMENT_IDS");
      }

      const ownedDocIds = new Set(allDocs.map((d) => d.id));
      const requestedSet = new Set(options.documentIds);

      for (const requestedId of requestedSet) {
        if (!ownedDocIds.has(requestedId)) {
          throw new Error("INVALID_DOCUMENT_IDS_FOR_APPLICATION");
        }
      }

      if (requestedSet.size !== ownedDocIds.size) {
        throw new Error("PARTIAL_ANALYSIS_NOT_SUPPORTED");
      }
    }

    const scopedDocs = allDocs;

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

    // Fail fast before running extractions or persisting any verification run if
    // any document is pending deletion or has an active (non-stale) processing lock.
    for (const doc of scopedDocs) {
      if (doc.processing_status === "deleting") {
        throw new Error("DOCUMENT_DELETING");
      }
      const existing = latestExtractionByDoc.get(doc.id);
      const hasValidExisting = !options.forceReextract &&
        existing?.extraction_status === "succeeded" &&
        doc.processing_status === "extracted";
      if (!hasValidExisting && isDocumentProcessingActive(doc)) {
        throw new Error("EXTRACTION_IN_PROGRESS");
      }
    }

    // 4. Process only missing, failed, or force-reextracted documents within
    // the bounded Edge Function execution budget. Partial progress is saved per
    // document; `persistFencedVerificationRun` only runs once ALL docs finish.
    const nowMs = options.nowMs ?? (() => Date.now());
    const startMs = nowMs();
    const executionBudgetMs = options.executionBudgetMs ??
      DEFAULT_ANALYSIS_EXECUTION_BUDGET_MS;
    const minExtractionBudgetMs = options.minExtractionBudgetMs ??
      DEFAULT_MIN_EXTRACTION_BUDGET_MS;
    const maxExtractionsPerRun = options.maxExtractionsPerRun ??
      DEFAULT_MAX_EXTRACTIONS_PER_RUN;

    let reusedExtractions = 0;
    let reprocessedDocuments = 0;
    const verifiableDocs: VerifiableDocument[] = [];
    const documentStatuses: AnalysisExecutionResult["documentStatuses"] = [];

    for (let idx = 0; idx < scopedDocs.length; idx++) {
      const doc = scopedDocs[idx];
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
        const fields =
          typeof data.fields === "object" && data.fields !== null &&
            !Array.isArray(data.fields)
            ? (data.fields as Record<string, unknown>)
            : {};

        verifiableDocs.push({
          id: doc.id,
          documentType: doc.document_type,
          mimeType: doc.mime_type,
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

      // Check execution budget & per-run extraction cap BEFORE starting another
      // Gemini extraction so we never risk blowing the gateway timeout.
      const remainingMs = executionBudgetMs - (nowMs() - startMs);
      if (
        reprocessedDocuments >= maxExtractionsPerRun ||
        remainingMs < minExtractionBudgetMs
      ) {
        const remainingDocumentIds = scopedDocs
          .slice(idx)
          .filter((d) => {
            const ex = latestExtractionByDoc.get(d.id);
            const alreadyDone = !options.forceReextract &&
              ex?.extraction_status === "succeeded" &&
              d.processing_status === "extracted";
            return !alreadyDone;
          })
          .map((d) => d.id);

        if (remainingDocumentIds.length > 0) {
          throw new AnalysisContinuationRequiredError({
            applicationId: app.id,
            processedCount: reprocessedDocuments,
            reusedCount: reusedExtractions,
            remainingDocumentIds,
            totalDocuments: scopedDocs.length,
          });
        }
      }

      // Run extraction for unextracted/stale/failed documents after confirming
      // this worker still owns the application analysis lock.
      try {
        const renewed = await renewApplicationAnalysisLock(
          serviceClient,
          lock,
          options.lockLeaseSeconds,
        );
        if (!renewed.valid) {
          throw new StaleAnalysisLockError();
        }

        const boundedGenerateMs = Math.max(
          5_000,
          Math.min(
            deps.gemini?.generateTimeoutMs ?? 50_000,
            remainingMs - 5_000,
          ),
        );
        const boundedDeps: PipelineDeps = {
          ...deps,
          gemini: {
            ...deps.gemini,
            generateTimeoutMs: boundedGenerateMs,
          },
        };

        reprocessedDocuments++;
        const processed = await processOwnedDocument(
          authContext,
          doc.id,
          { persistExtractionResult: true },
          serviceClient,
          boundedDeps,
        );
        verifiableDocs.push({
          id: doc.id,
          documentType: processed.document.document_type,
          mimeType: doc.mime_type,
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
      } catch (err) {
        if (
          err instanceof StaleAnalysisLockError ||
          err instanceof StaleExtractionLockError ||
          (err instanceof Error &&
            (err.message === "EXTRACTION_IN_PROGRESS" ||
              err.message === "DOCUMENT_DELETING" ||
              err.message === "STALE_ANALYSIS_LOCK" ||
              err.message === "STALE_EXTRACTION_LOCK"))
        ) {
          throw err;
        }

        verifiableDocs.push({
          id: doc.id,
          documentType: doc.document_type,
          mimeType: doc.mime_type,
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
    const readinessScore = computeDeterministicReadinessScore(
      evaluation.metrics,
    );
    const classifiedOnlyCount = verifiableDocs.filter((d) =>
      d.documentType !== "unknown" && d.extractionStatus !== "succeeded"
    ).length;
    const uploadedOnlyCount = verifiableDocs.filter((d) =>
      d.documentType === "unknown" && d.extractionStatus !== "succeeded"
    ).length;
    const unifiedReadiness = computeUnifiedScoreSummary({
      metrics: evaluation.metrics,
      userConfirmedMatchCount: 0,
      automatedVerifiedMatchCount: evaluation.metrics.satisfiedRequirements,
      classifiedOnlyCount,
      uploadedOnlyCount,
      probableMatchCount: 0,
      conflictingCount: evaluation.findings.filter((f) =>
        f.findingType === "name_mismatch" ||
        f.findingType === "date_inconsistency"
      ).length,
    });

    const summary =
      `Score ${readinessScore.total}/100 (${evaluation.overallReadiness}): ` +
      `${evaluation.metrics.satisfiedRequirements}/${evaluation.metrics.totalRequirements} requirements satisfied, ` +
      `${evaluation.findings.length} finding(s) recorded.`;

    // 6. Renew lease and persist verification run + findings + stale flags
    // inside a single fenced PostgreSQL transaction so an expired/stale worker
    // can never commit results or invalidate a newer worker's run.
    const preCommitLease = await renewApplicationAnalysisLock(
      serviceClient,
      lock,
      options.lockLeaseSeconds,
    );
    if (!preCommitLease.valid) {
      throw new StaleAnalysisLockError();
    }

    const persisted = await persistFencedVerificationRun(serviceClient, lock, {
      overallReadiness: evaluation.overallReadiness,
      readinessScore: readinessScore.total,
      scoreBreakdown: readinessScore,
      summary,
      findings: evaluation.findings,
      invalidatePrevious: Boolean(options.invalidatePreviousRuns),
      applicationStatus: mapReadinessToApplicationStatus(
        evaluation.overallReadiness,
      ),
    });

    return {
      verificationRunId: persisted.verificationRunId,
      applicationId: app.id,
      status: "completed",
      overallReadiness: evaluation.overallReadiness,
      readinessScore,
      unifiedReadiness,
      summary,
      disclaimer:
        "Informational readiness check only; SUBMITSAFE does not guarantee official acceptance or legal validity.",
      findings: persisted.findings,
      documentStatuses,
      reusedExtractions,
      reprocessedDocuments,
      invalidatedRunCount: persisted.invalidatedRunCount,
    };
  } finally {
    await releaseApplicationAnalysisLock(serviceClient, lock);
  }
}
