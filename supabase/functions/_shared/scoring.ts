import type { ReadinessScoreBreakdown, ScoreComponent } from "./types.ts";
import type { VerificationRuleSummary } from "./verification_rules.ts";

export const SCORE_WEIGHTS = {
  completeness: 40,
  validity: 30,
  consistency: 30,
} as const;

/**
 * Computes a deterministic, explainable readiness score (0..100) strictly from
 * verified rule metrics. Identical inputs always yield identical outputs.
 */
export function computeDeterministicReadinessScore(
  metrics: VerificationRuleSummary,
): ReadinessScoreBreakdown {
  // 1. Completeness (0..40)
  const completenessScore = metrics.totalRequirements > 0
    ? Math.round(
      (metrics.satisfiedRequirements / metrics.totalRequirements) *
        SCORE_WEIGHTS.completeness,
    )
    : 0;

  const completenessDetails = metrics.totalRequirements > 0
    ? `${metrics.satisfiedRequirements} of ${metrics.totalRequirements} confirmed requirements satisfied.`
    : "No confirmed requirements available to evaluate completeness.";

  // 2. Document Validity & Quality (0..30)
  // Conservative: award 0 if no extracted documents exist yet.
  let validityScore = 0;
  let validityDetails = "No extracted documents available to assess validity.";
  if (metrics.extractedDocumentCount > 0) {
    const coverageRatio = metrics.totalRequirements > 0
      ? Math.min(1, metrics.satisfiedRequirements / metrics.totalRequirements)
      : 1;
    const baseValidity = Math.round(SCORE_WEIGHTS.validity * coverageRatio);
    const penalties = metrics.expiredCount * 15 +
      metrics.unreadableErrorCount * 10 +
      metrics.unreadableWarningCount * 4 +
      metrics.dateInconsistencyCount * 10 +
      metrics.requirementViolationCount * 10;
    validityScore = Math.max(0, baseValidity - penalties);
    validityDetails = penalties === 0
      ? "All extracted documents passed date, recency, and legibility checks."
      : `Deducted ${penalties} points for expired, unreadable, or inconsistent document checks.`;
  }

  // 3. Cross-Document Identity Consistency (0..30)
  // Conservative: requires >= 2 extracted documents with applicantName for full points.
  let consistencyScore = 0;
  let consistencyDetails =
    "Insufficient extracted identity fields to cross-verify applicant identity.";

  if (metrics.documentsWithApplicantName === 1) {
    consistencyScore = 15;
    consistencyDetails =
      "Single-document identity extracted; upload a second document to cross-verify.";
  } else if (metrics.documentsWithApplicantName >= 2) {
    const mismatchPenalty = metrics.nameMismatchCount * 20;
    consistencyScore = Math.max(0, SCORE_WEIGHTS.consistency - mismatchPenalty);
    consistencyDetails = metrics.nameMismatchCount === 0
      ? `Applicant identity matches across ${metrics.documentsWithApplicantName} extracted documents.`
      : `Detected ${metrics.nameMismatchCount} cross-document name mismatch(es).`;
  }

  const components: ScoreComponent[] = [
    {
      key: "completeness",
      label: "Required Documents",
      score: completenessScore,
      maxScore: SCORE_WEIGHTS.completeness,
      details: completenessDetails,
    },
    {
      key: "validity",
      label: "Validity & Quality",
      score: validityScore,
      maxScore: SCORE_WEIGHTS.validity,
      details: validityDetails,
    },
    {
      key: "consistency",
      label: "Cross-Document Identity",
      score: consistencyScore,
      maxScore: SCORE_WEIGHTS.consistency,
      details: consistencyDetails,
    },
  ];

  const total = components.reduce((sum, c) => sum + c.score, 0);

  return {
    total,
    max: SCORE_WEIGHTS.completeness + SCORE_WEIGHTS.validity +
      SCORE_WEIGHTS.consistency,
    components,
  };
}

export interface UnifiedReadinessScoreSummary {
  automatedScore: ReadinessScoreBreakdown;
  userConfirmedMatchCount: number;
  automatedVerifiedMatchCount: number;
  classifiedOnlyCount: number;
  uploadedOnlyCount: number;
  probableMatchCount: number;
  conflictingCount: number;
  /**
   * User confirmations never inflate automated validity/consistency scores
   * or claim official legal authentication.
   */
  note: string;
}

/**
 * Single source of truth combining deterministic 40/30/30 scoring with honest
 * requirement-document match states.
 */
export function computeUnifiedScoreSummary(params: {
  metrics: VerificationRuleSummary;
  userConfirmedMatchCount: number;
  automatedVerifiedMatchCount: number;
  classifiedOnlyCount: number;
  uploadedOnlyCount: number;
  probableMatchCount: number;
  conflictingCount: number;
}): UnifiedReadinessScoreSummary {
  const automatedScore = computeDeterministicReadinessScore(params.metrics);
  return {
    automatedScore,
    userConfirmedMatchCount: Math.max(0, params.userConfirmedMatchCount),
    automatedVerifiedMatchCount: Math.max(
      0,
      params.automatedVerifiedMatchCount,
    ),
    classifiedOnlyCount: Math.max(0, params.classifiedOnlyCount),
    uploadedOnlyCount: Math.max(0, params.uploadedOnlyCount),
    probableMatchCount: Math.max(0, params.probableMatchCount),
    conflictingCount: Math.max(0, params.conflictingCount),
    note: params.userConfirmedMatchCount > 0
      ? "User-confirmed matches are tracked separately from automated verification and do not represent official government authentication."
      : "Score reflects deterministic automated checks only (40 completeness / 30 validity / 30 consistency).",
  };
}
