import type {
  FindingSeverity,
  FindingType,
  UserReviewStatus,
  VerificationFindingDto,
} from "../api/edge-client";

export const SEVERITY_ORDER: readonly FindingSeverity[] = [
  "critical",
  "error",
  "warning",
  "info",
];

export const FINDING_CATEGORY_LABELS: Record<FindingType, string> = {
  missing_document: "Missing Document",
  expired_document: "Expired Document",
  name_mismatch: "Identity Mismatch",
  date_inconsistency: "Date Inconsistency",
  unreadable_document: "Unreadable / Low Quality",
  incomplete_information: "Incomplete Information",
  requirement_not_met: "Rule Not Met",
  other: "Other",
};

/**
 * Groups findings in deterministic severity order (`critical` -> `error` -> `warning` -> `info`).
 */
export function groupFindingsBySeverity(
  findings: VerificationFindingDto[],
): Record<FindingSeverity, VerificationFindingDto[]> {
  const grouped: Record<FindingSeverity, VerificationFindingDto[]> = {
    critical: [],
    error: [],
    warning: [],
    info: [],
  };

  for (const finding of findings) {
    grouped[finding.severity]?.push(finding);
  }

  return grouped;
}

/**
 * Enforces the Smart Fix Center policy:
 * `error` and `critical` findings CANNOT become `resolved` through manual
 * confirmation; they require a subsequent passing revalidation run.
 */
export function canManuallyResolveFinding(
  finding: Pick<VerificationFindingDto, "severity" | "user_review_status">,
): boolean {
  if (finding.user_review_status === "resolved") {
    return false;
  }
  return finding.severity === "warning" || finding.severity === "info";
}

export function getAllowedManualReviewTransitions(
  finding: Pick<VerificationFindingDto, "severity" | "user_review_status">,
): UserReviewStatus[] {
  const transitions: UserReviewStatus[] = [];
  if (finding.user_review_status !== "acknowledged") {
    transitions.push("acknowledged");
  }
  if (finding.user_review_status !== "dismissed") {
    transitions.push("dismissed");
  }
  if (finding.user_review_status !== "pending") {
    transitions.push("pending");
  }
  if (canManuallyResolveFinding(finding)) {
    transitions.push("resolved");
  }
  return transitions;
}

export function isMigration0004MissingError(error: {
  code?: string;
  message?: string;
} | null): boolean {
  if (!error) {
    return false;
  }
  const code = error.code ?? "";
  const msg = (error.message ?? "").toLowerCase();
  return (
    code === "42P01" ||
    code === "42703" ||
    code === "PGRST204" ||
    code === "PGRST205" ||
    msg.includes("does not exist") ||
    msg.includes("schema cache")
  );
}
