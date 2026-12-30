import {
  EdgeFunctionError,
  type FindingSeverity,
  type FindingType,
  type OverallReadiness,
  type UserReviewStatus,
  type VerificationFindingDto,
} from "../api/edge-client";
import type { StatusTone } from "@/components/design-system/status-pill";
import type { ChecklistSummaryViewModel } from "./checklist-adapter";
import type {
  VerificationRunSummary,
  WorkspaceDocumentSummary,
} from "./server-queries";

export interface SeverityMeta {
  label: string;
  tone: StatusTone;
  rank: number;
}

export const SEVERITY_META: Record<FindingSeverity, SeverityMeta> = {
  critical: { label: "Critical", tone: "err", rank: 0 },
  error: { label: "Error", tone: "err", rank: 1 },
  warning: { label: "Warning", tone: "warn", rank: 2 },
  info: { label: "Info", tone: "info", rank: 3 },
};

export const REVIEW_STATUS_META: Record<
  UserReviewStatus,
  { label: string; tone: StatusTone }
> = {
  pending: { label: "Open", tone: "warn" },
  acknowledged: { label: "Acknowledged", tone: "info" },
  resolved: { label: "Resolved", tone: "ok" },
  dismissed: { label: "Dismissed", tone: "neutral" },
};

export const READINESS_STATUS_META: Record<
  OverallReadiness,
  { label: string; tone: StatusTone }
> = {
  ready: { label: "Ready", tone: "ok" },
  needs_attention: { label: "Needs attention", tone: "warn" },
  incomplete: { label: "Incomplete", tone: "warn" },
  not_ready: { label: "Not ready", tone: "err" },
  pending: { label: "Pending", tone: "neutral" },
};

export const WHY_IT_MATTERS: Record<FindingType, string> = {
  missing_document:
    "Incomplete packets are frequently held or returned before review begins.",
  expired_document:
    "Certificates past their valid date window may fail institutional verification checks.",
  name_mismatch:
    "Different name spellings across forms and IDs can delay identity verification.",
  date_inconsistency:
    "Conflicting dates of birth or issuance dates raise verification flags during review.",
  unreadable_document:
    "Low-contrast, blurred, or cropped scans prevent reliable field verification.",
  incomplete_information:
    "Missing required details inside an uploaded document leave the rule unverified.",
  requirement_not_met:
    "One or more confirmed checklist rules are not satisfied by the attached file.",
  other:
    "Review this finding carefully against your confirmed official application rules.",
};

export interface CheckSummaryCounts {
  passedDocs: number;
  failedChecks: number;
  warningChecks: number;
  unverifiedChecks: number;
  missingDocs: number;
  infoNotes: number;
}

export interface CrossDocumentEvidence {
  findingId: string;
  comparisonField: string;
  fieldLabel: string;
  referenceDocumentId: string;
  referenceDocumentName: string;
  referenceValue: string | null;
  mismatchedDocumentId: string;
  mismatchedDocumentName: string;
  mismatchedValue: string | null;
}

/**
 * Safety guard: never display a passing `Ready` status when the verification
 * run is stale OR when any unresolved `critical`/`error` finding remains.
 */
export function deriveDisplayedReadiness(
  run: Pick<VerificationRunSummary, "overall_readiness" | "is_stale">,
  findings: readonly Pick<
    VerificationFindingDto,
    "severity" | "user_review_status"
  >[],
): { label: string; tone: StatusTone; blockedByIssues: boolean } {
  if (run.is_stale) {
    return {
      label: "Stale — revalidate",
      tone: "warn",
      blockedByIssues: true,
    };
  }

  const hasUnresolvedBlocking = findings.some(
    (f) =>
      f.user_review_status !== "resolved" &&
      f.user_review_status !== "dismissed" &&
      (f.severity === "critical" || f.severity === "error"),
  );

  if (run.overall_readiness === "ready" && hasUnresolvedBlocking) {
    return {
      label: "Needs attention",
      tone: "err",
      blockedByIssues: true,
    };
  }

  const meta =
    READINESS_STATUS_META[run.overall_readiness] ??
    READINESS_STATUS_META.pending;
  return {
    label: meta.label,
    tone: meta.tone,
    blockedByIssues:
      run.overall_readiness === "not_ready" ||
      run.overall_readiness === "needs_attention" ||
      run.overall_readiness === "incomplete",
  };
}

/**
 * Computes strictly factual check counts from backend findings and checklist
 * state. Never marks documents as passed when the active run is stale.
 */
export function computeCheckSummary(params: {
  run: Pick<VerificationRunSummary, "is_stale"> | null;
  findings: readonly VerificationFindingDto[];
  checklistSummary?: ChecklistSummaryViewModel;
}): CheckSummaryCounts {
  const { run, findings, checklistSummary } = params;
  const unresolved = findings.filter(
    (f) =>
      f.user_review_status !== "resolved" &&
      f.user_review_status !== "dismissed",
  );

  const failedChecks = unresolved.filter(
    (f) => f.severity === "critical" || f.severity === "error",
  ).length;
  const warningChecks = unresolved.filter(
    (f) => f.severity === "warning",
  ).length;
  const infoNotes = unresolved.filter((f) => f.severity === "info").length;

  const unreadableFindingCount = unresolved.filter(
    (f) => f.finding_type === "unreadable_document",
  ).length;
  const missingFindingCount = unresolved.filter(
    (f) => f.finding_type === "missing_document",
  ).length;

  const passedDocs =
    run && !run.is_stale ? (checklistSummary?.readyConfirmed ?? 0) : 0;
  const unverifiedChecks = Math.max(
    unreadableFindingCount,
    checklistSummary
      ? checklistSummary.confirmedItems.filter(
          (i) => i.status === "unable_to_verify",
        ).length
      : 0,
  );
  const missingDocs = Math.max(
    missingFindingCount,
    checklistSummary?.missingConfirmed ?? 0,
  );

  return {
    passedDocs,
    failedChecks,
    warningChecks,
    unverifiedChecks,
    missingDocs,
    infoNotes,
  };
}

/**
 * Masks long sensitive identifiers (keeping at most last 4 visible characters)
 * while leaving human names or dates readable.
 */
export function maskSensitiveIdentifier(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length <= 4) {
    return trimmed;
  }
  const visible = trimmed.slice(-4);
  return `${"•".repeat(Math.min(6, trimmed.length - 4))}${visible}`;
}

function readExtractedFieldString(
  doc: WorkspaceDocumentSummary,
  fieldKey: string,
): string | null {
  const raw = doc.latest_extraction?.fields?.[fieldKey];
  if (typeof raw !== "string") {
    return null;
  }
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Resolves side-by-side cross-document evidence strictly from authenticated
 * `extraction_results` rows. Never invents page numbers, text coordinates,
 * confidence scores, or missing content.
 */
export function resolveCrossDocumentEvidence(
  finding: VerificationFindingDto,
  documents: readonly WorkspaceDocumentSummary[],
): CrossDocumentEvidence | null {
  if (
    finding.finding_type !== "name_mismatch" &&
    finding.finding_type !== "date_inconsistency"
  ) {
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

  const rawField =
    typeof finding.evidence?.comparisonField === "string"
      ? finding.evidence.comparisonField
      : finding.finding_type === "name_mismatch"
        ? "applicantName"
        : "dateOfBirth";

  const fieldLabel =
    rawField === "applicantName"
      ? "Applicant name"
      : rawField === "dateOfBirth"
        ? "Date of birth"
        : rawField === "expiryDate"
          ? "Expiry date"
          : rawField === "issueDate"
            ? "Issue date"
            : rawField;

  return {
    findingId: finding.id,
    comparisonField: rawField,
    fieldLabel,
    referenceDocumentId: refDoc.id,
    referenceDocumentName: refDoc.original_filename,
    referenceValue: readExtractedFieldString(refDoc, rawField),
    mismatchedDocumentId: misDoc.id,
    mismatchedDocumentName: misDoc.original_filename,
    mismatchedValue: readExtractedFieldString(misDoc, rawField),
  };
}

/**
 * Maps backend `origin/backend-dev` (`7169dc5`) error codes into clear,
 * actionable messages. Never auto-retries state-changing requests.
 */
export function formatRevalidationError(err: unknown): {
  title: string;
  message: string;
  retryable: boolean;
} {
  if (err instanceof EdgeFunctionError) {
    const detailsObj =
      err.details && typeof err.details === "object"
        ? (err.details as Record<string, unknown>)
        : null;
    const lockExpiresAt =
      typeof detailsObj?.lockExpiresAt === "string"
        ? detailsObj.lockExpiresAt
        : null;
    const retryAfter =
      typeof detailsObj?.retryAfterSeconds === "number" &&
      Number.isFinite(detailsObj.retryAfterSeconds) &&
      detailsObj.retryAfterSeconds > 0
        ? Math.ceil(detailsObj.retryAfterSeconds)
        : null;

    if (err.status === 0 || err.code === "NETWORK_ERROR") {
      return {
        title: "Unable to reach verification service",
        message:
          err.message ||
          "Could not connect to the verification backend. Check your connection and confirm this site origin is permitted by CORS (ALLOWED_ORIGINS).",
        retryable: true,
      };
    }

    if (err.status === 429 || err.code === "RATE_LIMITED") {
      return {
        title: "Too many requests",
        message: retryAfter
          ? `Rate limit reached. Wait about ${retryAfter} seconds before retrying.`
          : "Rate limit reached. Wait briefly before retrying.",
        retryable: true,
      };
    }

    if (err.status === 415 && err.code === "UNSUPPORTED_MEDIA_TYPE") {
      return {
        title: "Invalid or mismatched file format",
        message:
          "The uploaded file content does not match a supported PDF, JPEG, PNG, or WebP signature. Re-export and upload the file again.",
        retryable: false,
      };
    }

    switch (err.code) {
      case "ANALYSIS_IN_PROGRESS":
        return {
          title: "Analysis already in progress",
          message: lockExpiresAt
            ? `Another analysis or revalidation run is active (lease expires around ${new Date(lockExpiresAt).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" })}). Wait briefly before retrying.`
            : "Another analysis or revalidation run is currently active for this application. Wait briefly before retrying.",
          retryable: true,
        };
      case "ANALYSIS_LOCK_LOST":
        return {
          title: "Verification lease expired",
          message:
            "This analysis lease expired or was reclaimed by a newer run. Your previous verification report is preserved — retry when ready.",
          retryable: true,
        };
      case "EXTRACTION_IN_PROGRESS":
        return {
          title: "Document extraction in progress",
          message:
            "One or more documents are currently being processed. Wait for extraction to finish, then retry.",
          retryable: true,
        };
      case "EXTRACTION_LOCK_LOST":
        return {
          title: "Document processing lease lost",
          message:
            "The processing lease expired and was reclaimed by a newer request. Wait briefly and retry.",
          retryable: true,
        };
      case "DOCUMENT_DELETING":
        return {
          title: "Document deletion pending",
          message:
            "This document is pending deletion and cannot be processed. Finish deleting it before running verification.",
          retryable: true,
        };
      case "DELETION_IN_PROGRESS":
        return {
          title: "Deletion already in progress",
          message:
            "A deletion request is already active for this document. Wait briefly and retry if needed.",
          retryable: true,
        };
      case "DELETION_LOCK_LOST":
        return {
          title: "Deletion lease interrupted",
          message:
            "The deletion lease expired or was reclaimed by another attempt. Retry deletion to finish cleanup.",
          retryable: true,
        };
      case "STORAGE_CLEANUP_PENDING":
        return {
          title: "Storage cleanup pending",
          message:
            "File removal timed out with an unconfirmed status. The document stays locked as deleting — retry deletion shortly to confirm cleanup.",
          retryable: true,
        };
      case "STORAGE_CLEANUP_FAILED":
        return {
          title: "Storage cleanup failed",
          message:
            "Removing the stored file failed. The document remains marked as deleting so you can safely retry deletion.",
          retryable: true,
        };
      case "RATE_LIMIT_UNAVAILABLE":
        return {
          title: "Service temporarily unavailable",
          message:
            "Request limit checks are temporarily unavailable. Please retry in a moment.",
          retryable: true,
        };
      case "PARTIAL_ANALYSIS_NOT_SUPPORTED":
        return {
          title: "Full-application check required",
          message:
            "Partial-document readiness scoring is not supported. Run analysis across the entire application.",
          retryable: false,
        };
      case "REVALIDATION_REQUIRED":
        return {
          title: "Revalidation required",
          message:
            "Error and critical findings cannot be marked resolved manually. Replace the document and run revalidation to confirm the fix.",
          retryable: false,
        };
      case "UNCONFIRMED_REQUIREMENTS":
        return {
          title: "Unconfirmed requirements pending",
          message:
            "Confirm or exclude draft requirements in the Requirements tab before running verification.",
          retryable: false,
        };
      case "UNSUPPORTED_MEDIA_TYPE":
        return {
          title: "Unsupported file format",
          message:
            "Upload a valid PDF, JPEG, PNG, or WebP document before retrying.",
          retryable: false,
        };
      case "AI_NOT_CONFIGURED":
        return {
          title: "Verification service unavailable",
          message:
            "The server AI configuration is currently incomplete. No changes were made to your existing report.",
          retryable: false,
        };
      default:
        return {
          title: "Verification could not complete",
          message: err.message,
          retryable: err.status >= 500 || err.status === 409,
        };
    }
  }

  return {
    title: "Verification could not complete",
    message:
      err instanceof Error
        ? err.message
        : "Unable to reach the verification service right now. Please try again shortly.",
    retryable: true,
  };
}

export type DocumentActionKind = "classify" | "extract" | "replace" | "delete";

/**
 * Formats document panel errors while keeping local validation/upload failures
 * distinct from backend `EdgeFunctionError` verification errors.
 */
export function formatDocumentActionError(
  err: unknown,
  action: DocumentActionKind,
): {
  title: string;
  message: string;
  retryable: boolean;
} {
  if (err instanceof EdgeFunctionError) {
    return formatRevalidationError(err);
  }

  const titles: Record<DocumentActionKind, string> = {
    classify: "Document classification failed",
    extract: "Document extraction failed",
    replace: "Document replacement failed",
    delete: "Document deletion failed",
  };
  const fallbacks: Record<DocumentActionKind, string> = {
    classify: "Unable to classify this document right now.",
    extract: "Unable to extract fields from this document right now.",
    replace: "Unable to upload or register the replacement document.",
    delete: "Unable to delete this document right now.",
  };

  return {
    title: titles[action],
    message: err instanceof Error && err.message ? err.message : fallbacks[action],
    retryable: false,
  };
}

export function filterAndSortFindings(
  findings: readonly VerificationFindingDto[],
  params: {
    query: string;
    severityFilter: "all" | FindingSeverity;
    statusFilter: "all" | "open" | UserReviewStatus;
  },
): VerificationFindingDto[] {
  const q = params.query.trim().toLowerCase();
  return findings
    .filter((f) => {
      if (params.severityFilter !== "all" && f.severity !== params.severityFilter) {
        return false;
      }
      if (params.statusFilter === "open") {
        if (
          f.user_review_status === "resolved" ||
          f.user_review_status === "dismissed"
        ) {
          return false;
        }
      } else if (
        params.statusFilter !== "all" &&
        f.user_review_status !== params.statusFilter
      ) {
        return false;
      }
      if (!q) {
        return true;
      }
      return (
        f.description.toLowerCase().includes(q) ||
        f.finding_type.toLowerCase().includes(q) ||
        (f.suggested_action?.toLowerCase().includes(q) ?? false)
      );
    })
    .sort((a, b) => {
      const sevDiff =
        (SEVERITY_META[a.severity]?.rank ?? 9) -
        (SEVERITY_META[b.severity]?.rank ?? 9);
      if (sevDiff !== 0) {
        return sevDiff;
      }
      return a.created_at.localeCompare(b.created_at);
    });
}
