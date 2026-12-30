import type {
  ApplicationRequirementDto,
  VerificationFindingDto,
} from "../api/edge-client";
import type {
  SystemRequirementSummary,
  VerificationRunSummary,
  WorkspaceDocumentSummary,
} from "./server-queries";

export type ChecklistStatus =
  | "not_uploaded"
  | "uploaded"
  | "processing"
  | "needs_correction"
  | "ready"
  | "unable_to_verify";

/**
 * Derived strictly from `is_mandatory` (`true` | `false`).
 * Dedicated conditional requirement logic is NOT supported by the backend
 * contract and must not be inferred client-side.
 */
export type RequirementMandatoryStatus = "required" | "optional" | "unspecified";

/**
 * Aligned strictly to `origin/backend-dev` commit `7169dc5`:
 * - `requirement_templates.provenance_status`: `verified_official | starter_unverified`
 * - `application_requirements.provenance_status`: `ai_proposed | user_confirmed | verified_official | rejected`
 */
export type TemplateProvenanceStatus =
  | "verified_official"
  | "starter_unverified";

export type ApplicationRequirementProvenanceStatus =
  | "ai_proposed"
  | "user_confirmed"
  | "verified_official"
  | "rejected";

export type RequirementProvenance =
  | TemplateProvenanceStatus
  | ApplicationRequirementProvenanceStatus;

export type SupportedDocumentMimeType =
  | "application/pdf"
  | "image/jpeg"
  | "image/png"
  | "image/webp";

/**
 * Optional frontend-only compatibility overlay matching migration `202612300008`
 * (`origin/backend-dev` commit `7169dc5`).
 *
 * Do NOT add these columns to live `server-queries.ts` `.select(...)` strings
 * until migration `0008` is confirmed applied remotely.
 */
export interface Migration0008RequirementFields {
  obtain_instructions?: string | null;
  is_mandatory?: boolean | null;
  accepted_formats?: SupportedDocumentMimeType[] | string[] | null;
  validity_guidance?: string | null;
  official_source_url?: string | null;
  provenance_status?: string | null;
  requirement_template_id?: string | null;
}

export type SystemRequirementInput = SystemRequirementSummary &
  Migration0008RequirementFields;

export type ApplicationRequirementInput = ApplicationRequirementDto &
  Migration0008RequirementFields;

export interface ChecklistItemViewModel {
  id: string;
  code: string;
  source: "system_template" | "application_requirement";
  confirmationStatus: "confirmed" | "proposed" | "rejected";
  provenance: RequirementProvenance;
  /** Strictly mapped from `is_mandatory` — never inferred as conditional. */
  mandatoryStatus: RequirementMandatoryStatus;
  title: string;
  /** Mapped from `description`. */
  purpose: string;
  /** Mapped from `required_document_type`. */
  requiredDocumentType: string;
  /** Mapped from `obtain_instructions` when supplied. */
  obtainInstructions: string | null;
  /** Mapped from `accepted_formats` MIME array when supplied. */
  acceptedFormats: string[] | null;
  /** Mapped from `validity_guidance` (or structured `validation_rules`). */
  validityGuidance: string | null;
  /** Mapped from `official_source_url` (or baseline `source_reference`). */
  officialSourceUrl: string | null;
  /**
   * Mirrors migration `202612300008` invariants:
   * - Templates: `https:` URL AND `provenance_status === "verified_official"` AND `source_verified_at` set
   *   (or on baseline rows lacking `provenance_status`, `https:` URL AND `source_verified_at` set).
   * - Application requirements: `https:` URL AND `provenance_status === "verified_official"`.
   */
  officialSourceVerified: boolean;
  sourceVerifiedAt: string | null;
  status: ChecklistStatus;
  matchedDocument: WorkspaceDocumentSummary | null;
  activeFindings: VerificationFindingDto[];
}

export interface ChecklistSummaryViewModel {
  /** Authoritative confirmed requirements that participate in readiness checks. */
  confirmedItems: ChecklistItemViewModel[];
  /**
   * Starter template guidance labeled `starter_unverified` (display-deduplicated
   * against equivalent confirmed requirements by template ID or exact
   * `required_document_type`, never by fuzzy title).
   */
  starterGuidanceItems: ChecklistItemViewModel[];
  /** Count of redundant starter templates suppressed from display only. */
  suppressedStarterCount: number;
  /** AI-proposed drafts (`ai_proposed`) awaiting explicit confirmation. */
  proposedItems: ChecklistItemViewModel[];
  excludedItems: ChecklistItemViewModel[];
  totalConfirmed: number;
  uploadedConfirmed: number;
  confirmedMandatoryTotal: number;
  confirmedMandatoryUploaded: number;
  verifiedDocumentsCount: number;
  totalUploadedDocuments: number;
  readyConfirmed: number;
  needsActionConfirmed: number;
  missingConfirmed: number;
}

export interface NameMismatchComparison {
  findingId: string;
  referenceDocumentId: string;
  referenceDocumentName: string;
  referenceApplicantName: string | null;
  mismatchedDocumentId: string;
  mismatchedDocumentName: string;
  mismatchedApplicantName: string | null;
}

const MIME_DISPLAY_LABELS: Record<string, string> = {
  "application/pdf": "PDF",
  "image/jpeg": "JPEG",
  "image/png": "PNG",
  "image/webp": "WebP",
};

/** Formats backend `accepted_formats` MIME strings into readable student labels. */
export function formatAcceptedFormats(formats: readonly string[]): string[] {
  const labels: string[] = [];
  for (const raw of formats) {
    const key = raw.trim().toLowerCase();
    if (!key) {
      continue;
    }
    labels.push(MIME_DISPLAY_LABELS[key] ?? raw.trim().toUpperCase());
  }
  return labels;
}

function readMandatoryStatus(
  isMandatory: boolean | null | undefined,
): RequirementMandatoryStatus {
  if (isMandatory === true) {
    return "required";
  }
  if (isMandatory === false) {
    return "optional";
  }
  return "unspecified";
}

function readAcceptedFormats(
  formats: readonly string[] | null | undefined,
): string[] | null {
  if (!Array.isArray(formats)) {
    return null;
  }
  const cleaned = formats
    .filter((f): f is string => typeof f === "string" && f.trim().length > 0)
    .map((f) => f.trim());
  return cleaned.length > 0 ? cleaned : null;
}

function readNonEmptyString(val: string | null | undefined): string | null {
  if (typeof val !== "string") {
    return null;
  }
  const trimmed = val.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function formatValidityFromRules(rules: Record<string, unknown>): string | null {
  const parts: string[] = [];
  if (rules.mustBeUnexpired === true) {
    parts.push("Must be unexpired");
  }
  if (
    typeof rules.maxAgeDays === "number" &&
    Number.isInteger(rules.maxAgeDays) &&
    rules.maxAgeDays > 0
  ) {
    parts.push(`Issued within ${rules.maxAgeDays} days`);
  }
  if (rules.requireNameMatch === true) {
    parts.push("Name must match other records");
  }
  return parts.length > 0 ? parts.join(" · ") : null;
}

export function isSafeHttpsUrl(raw: string | null | undefined): boolean {
  if (!raw) {
    return false;
  }
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function resolveTemplateProvenance(
  rawProvenance: string | null | undefined,
  sourceVerifiedAt: string | null,
): TemplateProvenanceStatus | "legacy_confirmed" {
  if (rawProvenance === "starter_unverified") {
    return "starter_unverified";
  }
  if (rawProvenance === "verified_official") {
    return "verified_official";
  }
  // Baseline `af79db1` rows lack `provenance_status`; treat as verified only when timestamped.
  return sourceVerifiedAt ? "verified_official" : "legacy_confirmed";
}

function resolveRequirementProvenance(
  status: ApplicationRequirementDto["status"],
  rawProvenance: string | null | undefined,
): ApplicationRequirementProvenanceStatus {
  if (status === "rejected" || rawProvenance === "rejected") {
    return "rejected";
  }
  if (rawProvenance === "verified_official" && status === "confirmed") {
    return "verified_official";
  }
  if (rawProvenance === "user_confirmed" && status === "confirmed") {
    return "user_confirmed";
  }
  if (status === "confirmed") {
    return "user_confirmed";
  }
  return "ai_proposed";
}

function deriveItemStatus(params: {
  matchedDocument: WorkspaceDocumentSummary | null;
  activeFindings: VerificationFindingDto[];
  hasFreshCompletedRun: boolean;
}): ChecklistStatus {
  const { matchedDocument, activeFindings, hasFreshCompletedRun } = params;

  if (!matchedDocument) {
    return "not_uploaded";
  }

  // Migration 0010 (`origin/backend-dev` `7b065a2`): durable terminal deletion state.
  if ((matchedDocument.processing_status as string) === "deleting") {
    return "not_uploaded";
  }

  if (matchedDocument.processing_status === "processing") {
    return "processing";
  }

  const extractionFailed =
    matchedDocument.latest_extraction?.extraction_status === "failed";
  const isUnreadable =
    matchedDocument.latest_extraction?.quality_status === "unreadable";

  if (
    matchedDocument.processing_status === "failed" ||
    extractionFailed ||
    isUnreadable
  ) {
    return "unable_to_verify";
  }

  const unresolvedBlockingOrWarning = activeFindings.some(
    (f) =>
      f.user_review_status !== "resolved" &&
      f.user_review_status !== "dismissed" &&
      (f.severity === "critical" ||
        f.severity === "error" ||
        f.severity === "warning"),
  );

  if (unresolvedBlockingOrWarning) {
    return "needs_correction";
  }

  if (
    matchedDocument.processing_status === "extracted" &&
    hasFreshCompletedRun
  ) {
    return "ready";
  }

  return "uploaded";
}

/**
 * Pure frontend view-model adapter joining actual Supabase/Edge records (and
 * optional migration `0008` fields once available) into the Smart Document
 * Checklist without inventing unsupported metadata or conflicting scores.
 */
export function buildChecklistViewModel(params: {
  systemTemplates: SystemRequirementInput[];
  applicationRequirements: ApplicationRequirementInput[];
  documents: WorkspaceDocumentSummary[];
  verificationRuns: VerificationRunSummary[];
  latestFindings: VerificationFindingDto[];
}): ChecklistSummaryViewModel {
  const activeRun =
    params.verificationRuns.find((r) => !r.is_stale && r.status === "completed") ??
    null;
  const hasFreshCompletedRun = Boolean(activeRun);
  const relevantFindings = hasFreshCompletedRun ? params.latestFindings : [];

  const docByType = new Map<string, WorkspaceDocumentSummary>();
  for (const doc of params.documents) {
    if (doc.document_type && doc.document_type !== "unknown") {
      if (!docByType.has(doc.document_type)) {
        docByType.set(doc.document_type, doc);
      }
    }
  }

  function findingsFor(
    doc: WorkspaceDocumentSummary | null,
    templateId: string | null,
    code: string,
  ): VerificationFindingDto[] {
    return relevantFindings.filter((f) => {
      if (doc && f.document_id === doc.id) {
        return true;
      }
      if (templateId && f.requirement_template_id === templateId) {
        return true;
      }
      const evidenceCode =
        typeof f.evidence?.requirementCode === "string"
          ? f.evidence.requirementCode
          : null;
      return evidenceCode === code;
    });
  }

  const confirmedItems: ChecklistItemViewModel[] = [];
  const starterGuidanceItems: ChecklistItemViewModel[] = [];
  const proposedItems: ChecklistItemViewModel[] = [];
  const excludedItems: ChecklistItemViewModel[] = [];

  for (const tpl of params.systemTemplates) {
    const verifiedAt = tpl.source_verified_at ?? null;
    const rawKind = resolveTemplateProvenance(tpl.provenance_status, verifiedAt);
    const provenance: RequirementProvenance =
      rawKind === "legacy_confirmed" ? "user_confirmed" : rawKind;
    const isStarter = rawKind === "starter_unverified";
    const matchedDocument = docByType.get(tpl.required_document_type) ?? null;
    const itemFindings = !isStarter
      ? findingsFor(matchedDocument, tpl.id, tpl.code)
      : [];
    const sourceUrl =
      readNonEmptyString(tpl.official_source_url) ??
      readNonEmptyString(tpl.source_reference);
    // Migration 0008 template invariant: verified_official requires BOTH https URL and source_verified_at.
    const sourceVerified =
      rawKind === "verified_official" &&
      isSafeHttpsUrl(sourceUrl) &&
      Boolean(verifiedAt);

    const vm: ChecklistItemViewModel = {
      id: `tpl:${tpl.id}`,
      code: tpl.code,
      source: "system_template",
      confirmationStatus: isStarter ? "proposed" : "confirmed",
      provenance,
      mandatoryStatus: readMandatoryStatus(tpl.is_mandatory),
      title: tpl.title,
      purpose: tpl.description || "Guidance from application template.",
      requiredDocumentType: tpl.required_document_type,
      obtainInstructions: readNonEmptyString(tpl.obtain_instructions),
      acceptedFormats: readAcceptedFormats(tpl.accepted_formats),
      validityGuidance:
        readNonEmptyString(tpl.validity_guidance) ??
        formatValidityFromRules(tpl.validation_rules ?? {}),
      officialSourceUrl: sourceUrl,
      officialSourceVerified: sourceVerified,
      sourceVerifiedAt: verifiedAt,
      status: !isStarter
        ? deriveItemStatus({
            matchedDocument,
            activeFindings: itemFindings,
            hasFreshCompletedRun,
          })
        : matchedDocument
          ? "uploaded"
          : "not_uploaded",
      matchedDocument,
      activeFindings: itemFindings,
    };

    if (isStarter) {
      starterGuidanceItems.push(vm);
    } else {
      confirmedItems.push(vm);
    }
  }

  for (const req of params.applicationRequirements) {
    const provenance = resolveRequirementProvenance(
      req.status,
      req.provenance_status,
    );
    const isConfirmed =
      req.status === "confirmed" &&
      (provenance === "user_confirmed" || provenance === "verified_official");
    const matchedDocument =
      docByType.get(req.required_document_type) ?? null;
    const itemFindings = isConfirmed
      ? findingsFor(matchedDocument, null, req.code)
      : [];
    const sourceUrl =
      readNonEmptyString(req.official_source_url) ??
      readNonEmptyString(req.source_reference);
    // Migration 0008 requirement invariant: verified_official requires non-null https official_source_url.
    const sourceVerified =
      provenance === "verified_official" && isSafeHttpsUrl(sourceUrl);

    const vm: ChecklistItemViewModel = {
      id: `req:${req.id}`,
      code: req.code,
      source: "application_requirement",
      confirmationStatus: req.status,
      provenance,
      mandatoryStatus: readMandatoryStatus(req.is_mandatory),
      title: req.title,
      purpose: req.description || "Extracted from application guidelines.",
      requiredDocumentType: req.required_document_type,
      obtainInstructions: readNonEmptyString(req.obtain_instructions),
      acceptedFormats: readAcceptedFormats(req.accepted_formats),
      validityGuidance:
        readNonEmptyString(req.validity_guidance) ??
        formatValidityFromRules(req.validation_rules ?? {}),
      officialSourceUrl: sourceUrl,
      officialSourceVerified: sourceVerified,
      sourceVerifiedAt: null,
      status: isConfirmed
        ? deriveItemStatus({
            matchedDocument,
            activeFindings: itemFindings,
            hasFreshCompletedRun,
          })
        : matchedDocument
          ? "uploaded"
          : "not_uploaded",
      matchedDocument,
      activeFindings: isConfirmed ? itemFindings : [],
    };

    if (req.status === "rejected" || provenance === "rejected") {
      excludedItems.push(vm);
    } else if (isConfirmed) {
      confirmedItems.push(vm);
    } else {
      proposedItems.push(vm);
    }
  }

  // Display-level safe deduplication: suppress `starter_unverified` templates ONLY
  // when an equivalent confirmed requirement exists by exact template ID or exact
  // normalized `required_document_type` (never fuzzy display-title matching).
  const confirmedTemplateIds = new Set<string>();
  const confirmedDocumentTypes = new Set<string>();
  for (const req of params.applicationRequirements) {
    if (req.status !== "confirmed") continue;
    if (typeof req.requirement_template_id === "string" && req.requirement_template_id.trim()) {
      confirmedTemplateIds.add(req.requirement_template_id.trim());
    }
    const normType = req.required_document_type.trim().toLowerCase();
    if (normType && normType !== "unknown") {
      confirmedDocumentTypes.add(normType);
    }
  }
  for (const item of confirmedItems) {
    if (item.source === "system_template") {
      confirmedTemplateIds.add(item.id.replace(/^tpl:/, ""));
    }
    const normType = item.requiredDocumentType.trim().toLowerCase();
    if (normType && normType !== "unknown") {
      confirmedDocumentTypes.add(normType);
    }
  }

  const dedupedStarterItems: ChecklistItemViewModel[] = [];
  let suppressedStarterCount = 0;
  for (const starter of starterGuidanceItems) {
    const rawTplId = starter.id.replace(/^tpl:/, "");
    const normType = starter.requiredDocumentType.trim().toLowerCase();
    const matchedById = confirmedTemplateIds.has(rawTplId);
    const matchedByExactType =
      normType.length > 0 &&
      normType !== "unknown" &&
      confirmedDocumentTypes.has(normType);
    if (matchedById || matchedByExactType) {
      suppressedStarterCount += 1;
    } else {
      dedupedStarterItems.push(starter);
    }
  }

  const uploadedConfirmed = confirmedItems.filter(
    (i) => i.matchedDocument !== null,
  ).length;
  const confirmedMandatory = confirmedItems.filter(
    (i) => i.mandatoryStatus === "required",
  );
  const confirmedMandatoryUploaded = confirmedMandatory.filter(
    (i) => i.matchedDocument !== null,
  ).length;
  const readyConfirmed = confirmedItems.filter(
    (i) => i.status === "ready",
  ).length;
  const verifiedDocumentsCount = hasFreshCompletedRun
    ? params.documents.filter((d) => {
        if (d.processing_status !== "extracted") return false;
        const hasBlocking = relevantFindings.some(
          (f) =>
            f.document_id === d.id &&
            f.user_review_status !== "resolved" &&
            f.user_review_status !== "dismissed" &&
            (f.severity === "critical" || f.severity === "error"),
        );
        return !hasBlocking;
      }).length
    : 0;
  const needsActionConfirmed = confirmedItems.filter(
    (i) => i.status === "needs_correction" || i.status === "unable_to_verify",
  ).length;
  const missingConfirmed = confirmedItems.filter(
    (i) => i.status === "not_uploaded",
  ).length;

  return {
    confirmedItems,
    starterGuidanceItems: dedupedStarterItems,
    suppressedStarterCount,
    proposedItems,
    excludedItems,
    totalConfirmed: confirmedItems.length,
    uploadedConfirmed,
    confirmedMandatoryTotal: confirmedMandatory.length,
    confirmedMandatoryUploaded,
    verifiedDocumentsCount,
    totalUploadedDocuments: params.documents.length,
    readyConfirmed,
    needsActionConfirmed,
    missingConfirmed,
  };
}

/**
 * Resolves side-by-side applicant name comparison details strictly from
 * authenticated `extraction_results` rows using the backend finding's
 * `referenceDocumentId` and `mismatchedDocumentId` (never logs values).
 */
export function resolveNameMismatchComparison(
  finding: VerificationFindingDto,
  documents: WorkspaceDocumentSummary[],
): NameMismatchComparison | null {
  if (finding.finding_type !== "name_mismatch") {
    return null;
  }
  const refId =
    typeof finding.evidence?.referenceDocumentId === "string"
      ? finding.evidence.referenceDocumentId
      : null;
  const misId =
    typeof finding.evidence?.mismatchedDocumentId === "string"
      ? finding.evidence.mismatchedDocumentId
      : finding.document_id;

  if (!refId || !misId) {
    return null;
  }

  const refDoc = documents.find((d) => d.id === refId);
  const misDoc = documents.find((d) => d.id === misId);
  if (!refDoc || !misDoc) {
    return null;
  }

  const refName =
    typeof refDoc.latest_extraction?.fields?.applicantName === "string"
      ? refDoc.latest_extraction.fields.applicantName
      : null;
  const misName =
    typeof misDoc.latest_extraction?.fields?.applicantName === "string"
      ? misDoc.latest_extraction.fields.applicantName
      : null;

  return {
    findingId: finding.id,
    referenceDocumentId: refDoc.id,
    referenceDocumentName: refDoc.original_filename,
    referenceApplicantName: refName,
    mismatchedDocumentId: misDoc.id,
    mismatchedDocumentName: misDoc.original_filename,
    mismatchedApplicantName: misName,
  };
}
