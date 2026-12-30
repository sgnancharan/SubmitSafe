export type JourneyStageKey = "prepare" | "verify" | "correct" | "ready";

export type JourneyStepState = "done" | "current" | "upcoming" | "skipped";

export interface JourneyStep {
  key: JourneyStageKey;
  label: string;
  state: JourneyStepState;
}

export interface JourneyInput {
  totalConfirmed: number;
  missingRequiredCount: number;
  hasAnyCompletedRun: boolean;
  isRunStale: boolean;
  overallReadiness: string | null;
  unresolvedBlockingCount: number;
  unresolvedWarningCount?: number;
  hasUnreadableDocument?: boolean;
}

export interface JourneyStateResult {
  currentStage: JourneyStageKey;
  steps: JourneyStep[];
}

/**
 * Pure deterministic mapping from actual backend application state to the
 * compact 4-stage preparation journey (`Prepare -> Verify -> Correct -> Ready`).
 *
 * Guarantees:
 * - Never marks `ready` merely because files are uploaded.
 * - Never marks `ready` on a stale run or with unresolved blocking findings.
 * - Skips `correct` visually when a fresh passing run needed zero corrections.
 * - Never implies probability of application acceptance.
 */
export function deriveApplicationJourney(input: JourneyInput): JourneyStateResult {
  const {
    totalConfirmed,
    missingRequiredCount,
    hasAnyCompletedRun,
    isRunStale,
    overallReadiness,
    unresolvedBlockingCount,
    unresolvedWarningCount = 0,
    hasUnreadableDocument = false,
  } = input;

  // Stage 1: Prepare (no confirmed rules or mandatory documents still missing)
  if (totalConfirmed === 0 || missingRequiredCount > 0) {
    return {
      currentStage: "prepare",
      steps: [
        { key: "prepare", label: "Prepare", state: "current" },
        { key: "verify", label: "Verify", state: "upcoming" },
        { key: "correct", label: "Correct", state: "upcoming" },
        { key: "ready", label: "Ready", state: "upcoming" },
      ],
    };
  }

  // Stage 3: Correct (stale run, blocking findings, unreadable file, or warnings requiring attention)
  const needsCorrection =
    (hasAnyCompletedRun && isRunStale) ||
    unresolvedBlockingCount > 0 ||
    hasUnreadableDocument ||
    (hasAnyCompletedRun &&
      overallReadiness === "needs_attention" &&
      unresolvedWarningCount > 0);

  if (needsCorrection) {
    return {
      currentStage: "correct",
      steps: [
        { key: "prepare", label: "Prepare", state: "done" },
        { key: "verify", label: "Verify", state: "done" },
        { key: "correct", label: "Correct", state: "current" },
        { key: "ready", label: "Ready", state: "upcoming" },
      ],
    };
  }

  // Stage 4: Ready (only when non-stale completed run confirms ready & 0 blocking findings)
  if (
    hasAnyCompletedRun &&
    !isRunStale &&
    overallReadiness === "ready" &&
    unresolvedBlockingCount === 0
  ) {
    return {
      currentStage: "ready",
      steps: [
        { key: "prepare", label: "Prepare", state: "done" },
        { key: "verify", label: "Verify", state: "done" },
        { key: "correct", label: "Correct", state: "skipped" },
        { key: "ready", label: "Ready", state: "current" },
      ],
    };
  }

  // Stage 2: Verify (ready to run initial or follow-up verification)
  return {
    currentStage: "verify",
    steps: [
      { key: "prepare", label: "Prepare", state: "done" },
      { key: "verify", label: "Verify", state: "current" },
      { key: "correct", label: "Correct", state: "upcoming" },
      { key: "ready", label: "Ready", state: "upcoming" },
    ],
  };
}
