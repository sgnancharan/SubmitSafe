export type DocumentMatchStatus =
  | "MATCHED"
  | "POSSIBLE_MATCH"
  | "NOT_MATCHED"
  | "NEEDS_USER_CONFIRMATION"
  | "NEEDS_REVIEW";

export type DocumentLifecycleStage =
  | "uploaded"
  | "classified"
  | "extracted"
  | "matched"
  | "checked"
  | "verified";

export const LIFECYCLE_STAGES: ReadonlyArray<{
  key: DocumentLifecycleStage;
  label: string;
  description: string;
}> = [
  {
    key: "uploaded",
    label: "Uploaded",
    description: "File stored privately with format and size validated.",
  },
  {
    key: "classified",
    label: "Classified",
    description: "Document type and subtype identified from content.",
  },
  {
    key: "extracted",
    label: "Extracted",
    description: "Readable fields extracted for checking.",
  },
  {
    key: "matched",
    label: "Matched",
    description: "Associated with an application requirement.",
  },
  {
    key: "checked",
    label: "Checked",
    description: "Compared against format, issuer, expiry, and identity rules.",
  },
  {
    key: "verified",
    label: "Verified",
    description:
      "Passed automated checks against a confirmed requirement (not legal authentication).",
  },
];

export interface DocumentMatchResultDto {
  documentId: string;
  requirementId: string;
  matchStatus: DocumentMatchStatus;
  confidence: number;
  reason: string;
  matchedSignals: string[];
  discrepancies: string[];
  lifecycleStage: DocumentLifecycleStage;
  whatWasChecked: string[];
  whatCouldNotBeChecked: string[];
  nextAction: string;
}

export interface HonestReadinessSummaryDto {
  totalMandatory: number;
  satisfiedMandatory: number;
  missingMandatory: number;
  optionalCount: number;
  needsReviewCount: number;
  needsConfirmationCount: number;
  uploadedOnlyCount: number;
  readinessPercentage: number | null;
  authenticityLimitation: string;
}

export const AUTHENTICITY_DISCLAIMER =
  "AI classification and automated checks do not prove government authenticity, seal validity, or official acceptance by an institution.";

export function matchStatusMeta(status: DocumentMatchStatus): {
  label: string;
  tone: "ok" | "warn" | "bad" | "neutral";
} {
  switch (status) {
    case "MATCHED":
      return { label: "MATCHED", tone: "ok" };
    case "POSSIBLE_MATCH":
      return { label: "POSSIBLE MATCH", tone: "warn" };
    case "NEEDS_USER_CONFIRMATION":
      return { label: "NEEDS CONFIRMATION", tone: "warn" };
    case "NEEDS_REVIEW":
      return { label: "NEEDS REVIEW", tone: "bad" };
    case "NOT_MATCHED":
      return { label: "NOT MATCHED", tone: "bad" };
  }
}

export function lifecycleStageIndex(stage: DocumentLifecycleStage): number {
  return LIFECYCLE_STAGES.findIndex((s) => s.key === stage);
}

/**
 * Resolves the safe initial upload destination for a researched requirement.
 *
 * Security invariant:
 * - If the research job is already linked to an application (`linkedApplicationId`),
 *   uploads are locked to that exact application.
 * - If the job is standalone (`null`/empty), NEVER silently default to
 *   `applications[0]` — require explicit user selection first.
 */
export function resolveInitialUploadDestination(params: {
  linkedApplicationId?: string | null;
  applications: ReadonlyArray<{ id: string; title: string }>;
}): {
  selectedAppId: string;
  isLocked: boolean;
  requiresExplicitSelection: boolean;
} {
  const linked = params.linkedApplicationId?.trim() || "";
  if (linked) {
    const exists = params.applications.some((app) => app.id === linked);
    return {
      selectedAppId: exists ? linked : "",
      isLocked: true,
      requiresExplicitSelection: !exists,
    };
  }

  return {
    selectedAppId: "",
    isLocked: false,
    requiresExplicitSelection: true,
  };
}
