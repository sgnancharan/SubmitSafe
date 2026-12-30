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
  | "possible_match"
  | "needs_review"
  | "user_confirmed"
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
  unclassifiedDocumentsCount: number;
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
  matchKind?: "exact" | "possible" | "needs_review" | "user_confirmed" | "none";
  activeFindings: VerificationFindingDto[];
  hasFreshCompletedRun: boolean;
}): ChecklistStatus {
  const {
    matchedDocument,
    matchKind = "exact",
    activeFindings,
    hasFreshCompletedRun,
  } = params;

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

  if (matchKind === "user_confirmed") {
    return hasFreshCompletedRun &&
        matchedDocument.processing_status === "extracted"
      ? "ready"
      : "user_confirmed";
  }

  if (matchKind === "possible") {
    return "possible_match";
  }

  if (matchKind === "needs_review") {
    return "needs_review";
  }

  if (
    matchedDocument.processing_status === "extracted" &&
    hasFreshCompletedRun
  ) {
    return "ready";
  }

  return "uploaded";
}

function normalizeMatchText(value: unknown): string {
  return typeof value === "string"
    ? value.toLowerCase().replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim()
    : "";
}

const CLASS_12_RE =
  /\b(?:class\s*(?:12|xii)|senior\s+school|senior\s+secondary|intermediate|hsc|12th|\+2|marks\s+statement\s+cum\s+certificate)\b/i;
const CLASS_10_RE =
  /\b(?:class\s*(?:10|x)|secondary\s+school|ssc|10th|matriculation|matric)\b/i;
const ACADEMIC_TYPE_RE =
  /\b(?:marksheet|marks\s+statement|academic\s+transcript|transcript|senior\s+school|class\s*12|hsc|intermediate|provisional|board\s+certificate)\b/i;

function buildDocMatchText(doc: WorkspaceDocumentSummary): string {
  const fields = doc.latest_extraction?.fields ?? {};
  // Uses extracted text/metadata and classification ONLY — NEVER filename alone.
  return [
    doc.document_type,
    fields.documentSubtype,
    fields.documentTitle,
    fields.examinationOrQualification,
    fields.issuerName,
    fields.notes,
  ]
    .map(normalizeMatchText)
    .filter(Boolean)
    .join(" | ");
}

/**
 * Matches an active uploaded document to a checklist requirement using:
 * 1. Exact `document_type === required_document_type` (excluding `unknown`).
 * 2. Evidence-based subtype/qualification compatibility (e.g., Class 12 marksheet
 *    recognizes `Marks Statement Cum Certificate` as `possible_match`, while
 *    strictly rejecting Class 10 marksheets for Class 12 requirements and never
 *    auto-verifying generic transcripts).
 */
export function matchDocumentForChecklistItem(
  activeDocs: readonly WorkspaceDocumentSummary[],
  req: {
    requiredDocumentType: string;
    title: string;
    description?: string;
  },
): {
  doc: WorkspaceDocumentSummary | null;
  matchKind: "exact" | "possible" | "needs_review" | "none";
} {
  const reqTypeNorm = normalizeMatchText(req.requiredDocumentType);
  const reqText = [req.requiredDocumentType, req.title, req.description ?? ""]
    .map(normalizeMatchText)
    .filter(Boolean)
    .join(" | ");

  // 1. Exact normalized document_type match (never matching `unknown`).
  if (reqTypeNorm && reqTypeNorm !== "unknown") {
    const exact = activeDocs.find(
      (d) => normalizeMatchText(d.document_type) === reqTypeNorm,
    );
    if (exact) {
      return { doc: exact, matchKind: "exact" };
    }
  }

  // 2. Evidence-based academic subtype / qualification compatibility (never filename alone).
  const reqWantsClass12 = CLASS_12_RE.test(reqText);
  const reqWantsClass10 = CLASS_10_RE.test(reqText);
  const reqIsAcademic = ACADEMIC_TYPE_RE.test(reqText);

  if (reqIsAcademic) {
    for (const doc of activeDocs) {
      const docTypeNorm = normalizeMatchText(doc.document_type);
      if (docTypeNorm === "unknown") continue;

      const docText = buildDocMatchText(doc);
      if (!ACADEMIC_TYPE_RE.test(docText)) continue;

      const docIsClass12 = CLASS_12_RE.test(docText);
      const docIsClass10 = CLASS_10_RE.test(docText);

      // Safety rule: Class 10 MUST NOT satisfy Class 12 (and vice versa).
      if (reqWantsClass12 && docIsClass10 && !docIsClass12) continue;
      if (reqWantsClass10 && docIsClass12 && !docIsClass10) continue;

      // Strong evidence match for Class 12 Marks Statement Cum Certificate
      if (reqWantsClass12 && docIsClass12) {
        return { doc, matchKind: "possible" };
      }

      // Generic academic_transcript against a specific certificate needs review/confirmation.
      if (docTypeNorm === "academic transcript" && reqWantsClass12) {
        return { doc, matchKind: "needs_review" };
      }

      if (docTypeNorm === "marksheet" && !reqWantsClass12 && !reqWantsClass10) {
        return { doc, matchKind: "possible" };
      }
    }
  }

  return { doc: null, matchKind: "none" };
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

  // Exclude deleting or replaced/inactive documents from active checklist matching.
  const activeDocs = params.documents.filter(
    (d) =>
      (d.processing_status as string) !== "deleting" &&
      (d as { is_active?: boolean | null }).is_active !== false,
  );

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
    const { doc: matchedDocument, matchKind } = matchDocumentForChecklistItem(
      activeDocs,
      {
        requiredDocumentType: tpl.required_document_type,
        title: tpl.title,
        description: tpl.description,
      },
    );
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
            matchKind,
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
    const { doc: matchedDocument, matchKind } = matchDocumentForChecklistItem(
      activeDocs,
      {
        requiredDocumentType: req.required_document_type,
        title: req.title,
        description: req.description,
      },
    );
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
            matchKind,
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
    ? activeDocs.filter((d) => {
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
  const unclassifiedDocumentsCount = activeDocs.filter(
    (d) =>
      d.document_type.trim().toLowerCase() === "unknown" ||
      d.processing_status === "uploaded",
  ).length;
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
    totalUploadedDocuments: activeDocs.length,
    unclassifiedDocumentsCount,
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
