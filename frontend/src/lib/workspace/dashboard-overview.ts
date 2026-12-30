import type { StatusTone } from "@/components/design-system/status-pill";
import { getApplicationStatusMeta } from "./dashboard-helpers";
import { resolveResumeAction, type ResumeAction } from "./resume-action";
import type { ApplicationSummary } from "./server-queries";

export type EffectiveStatusKey =
  | "ready"
  | "draft"
  | "collecting_documents"
  | "verifying"
  | "needs_attention"
  | "stale";

export interface ClassifiedApplicationStatus {
  key: EffectiveStatusKey;
  label: string;
  tone: StatusTone;
  /** True strictly when non-stale, confirmed > 0, no missing docs, zero blocking findings, and backend says ready. */
  isStrictlyReady: boolean;
  /** Clarifies non-blocking warnings/advisories or unclassified findings without ambiguous "1 open". */
  findingNote: string | null;
  findingTone: "ok" | "warn" | "err" | "neutral";
  /** True when confirmed_requirement_count is explicitly 0 (never count starter_unverified templates). */
  hasZeroConfirmedRequirements: boolean;
  /** Compact ratio string for table/row display (`"4/4"`, `"0/1"`, or `"—"` when unconfirmed/unavailable). */
  uploadRatioLabel: string;
  /** Accessible subtitle for rows/cards. */
  subtitle: string;
}

export interface DashboardAttentionItem {
  id: string;
  appId: string;
  appTitle: string;
  kind: "blocking" | "stale" | "warning" | "preparation";
  /** Concise uppercase category label matching the left panel reference (e.g. "REQUIREMENTS PENDING"). */
  categoryLabel: string;
  /** Short honest explanation of why this application needs action. */
  description: string;
  /** Backward-compatible single-line summary. */
  message: string;
  action: ResumeAction;
}

export interface DashboardRecentUpdate {
  appId: string;
  appTitle: string;
  statusLabel: string;
  statusTone: StatusTone;
  findingNote: string | null;
  updatedAt: string;
  href: string;
}

export interface DashboardOverviewData {
  totalCount: number;
  readyCount: number;
  inProgressCount: number;
  resumeTarget: {
    app: ApplicationSummary;
    stageLabel: string;
    nextStepText: string;
    action: ResumeAction;
  } | null;
  attentionItems: DashboardAttentionItem[];
  recentUpdates: DashboardRecentUpdate[];
}

/**
 * Classifies an application's honest readiness status strictly from
 * backend-derived fields without inventing scores, hiding stale runs, or
 * conflating non-blocking advisories with blocking errors.
 */
export function classifyApplicationStatus(
  app: ApplicationSummary,
): ClassifiedApplicationStatus {
  const confirmed = app.confirmed_requirement_count;
  const docs = app.document_count;
  const hasZeroConfirmed = confirmed === 0;
  const hasRatio =
    typeof confirmed === "number" && confirmed > 0 && typeof docs === "number";
  const uploadRatioLabel = hasRatio ? `${docs}/${confirmed}` : "—";
  const subtitle = hasZeroConfirmed
    ? "Review requirements"
    : (app.application_type_name ?? "Application");

  const hasClassified =
    typeof app.blocking_issue_count === "number" ||
    typeof app.warning_issue_count === "number" ||
    typeof app.info_issue_count === "number";
  const blocking = app.blocking_issue_count ?? 0;
  const warnings = app.warning_issue_count ?? 0;
  const advisories = app.info_issue_count ?? 0;
  const openUnclassified =
    !hasClassified && typeof app.open_issue_count === "number"
      ? app.open_issue_count
      : 0;

  let findingNote: string | null = null;
  let findingTone: "ok" | "warn" | "err" | "neutral" = "neutral";

  if (blocking > 0) {
    findingNote = `${blocking} blocking`;
    findingTone = "err";
  } else if (warnings > 0) {
    findingNote = `${warnings} warning${warnings === 1 ? "" : "s"}`;
    findingTone = "warn";
  } else if (advisories > 0) {
    findingNote = `${advisories} advisor${advisories === 1 ? "y" : "ies"}`;
    findingTone = "neutral";
  } else if (openUnclassified > 0) {
    findingNote = `${openUnclassified} finding${openUnclassified === 1 ? "" : "s"} (unclassified)`;
    findingTone = "warn";
  }

  // 1. Stale verification takes precedence over Ready
  if (app.latest_run_is_stale === true) {
    return {
      key: "stale",
      label: "Needs revalidation",
      tone: "warn",
      isStrictlyReady: false,
      findingNote: "Report outdated",
      findingTone: "warn",
      hasZeroConfirmedRequirements: hasZeroConfirmed,
      uploadRatioLabel,
      subtitle,
    };
  }

  // 2. Zero confirmed requirements is never Ready
  if (hasZeroConfirmed) {
    return {
      key: "draft",
      label: "Draft",
      tone: "neutral",
      isStrictlyReady: false,
      findingNote: null,
      findingTone: "neutral",
      hasZeroConfirmedRequirements: true,
      uploadRatioLabel: "—",
      subtitle: "Review requirements",
    };
  }

  // 3. Blocking findings prevent Ready regardless of status string
  if (blocking > 0) {
    return {
      key: "needs_attention",
      label: "Needs attention",
      tone: "err",
      isStrictlyReady: false,
      findingNote,
      findingTone: "err",
      hasZeroConfirmedRequirements: false,
      uploadRatioLabel,
      subtitle,
    };
  }

  // 4. Legitimately Ready only when backend reports ready, non-stale, 0 blocking, and no missing confirmed docs
  const docsComplete =
    confirmed === null ||
    confirmed === undefined ||
    docs === null ||
    docs === undefined ||
    docs >= confirmed;
  const backendReady =
    app.latest_overall_readiness === "ready" ||
    (app.latest_overall_readiness == null && app.status === "ready");
  const isStrictlyReady =
    backendReady &&
    blocking === 0 &&
    docsComplete &&
    !hasZeroConfirmed &&
    openUnclassified === 0;

  if (isStrictlyReady) {
    return {
      key: "ready",
      label: "Ready",
      tone: "ok",
      isStrictlyReady: true,
      findingNote,
      findingTone: warnings > 0 ? "warn" : "neutral",
      hasZeroConfirmedRequirements: false,
      uploadRatioLabel,
      subtitle,
    };
  }

  if (
    app.status === "needs_attention" ||
    app.status === "not_ready" ||
    app.latest_overall_readiness === "needs_attention" ||
    app.latest_overall_readiness === "not_ready" ||
    warnings > 0 ||
    openUnclassified > 0
  ) {
    return {
      key: "needs_attention",
      label: "Needs attention",
      tone: warnings > 0 && blocking === 0 ? "warn" : "err",
      isStrictlyReady: false,
      findingNote,
      findingTone: blocking > 0 ? "err" : "warn",
      hasZeroConfirmedRequirements: false,
      uploadRatioLabel,
      subtitle,
    };
  }

  const meta = getApplicationStatusMeta(app.status);
  const key: EffectiveStatusKey =
    app.status === "verifying"
      ? "verifying"
      : app.status === "collecting_documents"
        ? "collecting_documents"
        : "draft";

  return {
    key,
    label: meta.label,
    tone: meta.tone,
    isStrictlyReady: false,
    findingNote,
    findingTone,
    hasZeroConfirmedRequirements: false,
    uploadRatioLabel,
    subtitle,
  };
}

function priorityScoreForResume(
  app: ApplicationSummary,
  classified: ClassifiedApplicationStatus,
): number {
  if ((app.blocking_issue_count ?? 0) > 0) return 0;
  if (classified.key === "stale") return 1;
  if (
    typeof app.confirmed_requirement_count === "number" &&
    app.confirmed_requirement_count > 0 &&
    typeof app.document_count === "number" &&
    app.document_count < app.confirmed_requirement_count
  ) {
    return 2;
  }
  if (classified.key === "needs_attention") return 3;
  if (classified.hasZeroConfirmedRequirements) return 4;
  if (classified.key === "verifying") return 5;
  return 6;
}

function describeNextStep(
  app: ApplicationSummary,
  classified: ClassifiedApplicationStatus,
  action: ResumeAction,
): { stageLabel: string; nextStepText: string } {
  if (classified.key === "stale") {
    return {
      stageLabel: "Revalidation required",
      nextStepText: "Your next step: revalidate after document changes.",
    };
  }
  if ((app.blocking_issue_count ?? 0) > 0) {
    const n = app.blocking_issue_count ?? 0;
    return {
      stageLabel: "Issues identified",
      nextStepText: `Your next step: review ${n} blocking finding${n === 1 ? "" : "s"}.`,
    };
  }
  if (classified.hasZeroConfirmedRequirements) {
    return {
      stageLabel: "Requirements not confirmed yet",
      nextStepText: "Your next step: review and confirm your checklist requirements.",
    };
  }
  if (action.tab === "checklist" && action.label === "Upload missing documents") {
    return {
      stageLabel: "Document collection",
      nextStepText: "Your next step: upload missing documents.",
    };
  }
  if (action.tab === "fixes") {
    return {
      stageLabel: "Needs review",
      nextStepText: "Your next step: review flagged warnings before submitting.",
    };
  }
  return {
    stageLabel: "Verification",
    nextStepText: "Your next step: run verification to check readiness.",
  };
}

function buildAttentionMessage(
  app: ApplicationSummary,
  classified: ClassifiedApplicationStatus,
): {
  kind: DashboardAttentionItem["kind"];
  categoryLabel: string;
  description: string;
  message: string;
} | null {
  if ((app.blocking_issue_count ?? 0) > 0) {
    const n = app.blocking_issue_count ?? 0;
    return {
      kind: "blocking",
      categoryLabel: "Blocking issues",
      description: `Review ${n} blocking verification finding${n === 1 ? "" : "s"} before submitting.`,
      message: `${n} blocking issue${n === 1 ? "" : "s"} in ${app.title}`,
    };
  }
  if (classified.key === "stale") {
    return {
      kind: "stale",
      categoryLabel: "Revalidation required",
      description:
        "Documents changed after your last verification run. Revalidate to refresh results.",
      message: `Revalidate ${app.title} after recent document updates`,
    };
  }
  if (classified.hasZeroConfirmedRequirements) {
    return {
      kind: "preparation",
      categoryLabel: "Requirements pending",
      description:
        "Confirm your application requirements before uploading documents.",
      message: `Review requirements for ${app.title}`,
    };
  }
  if ((app.warning_issue_count ?? 0) > 0 && !classified.isStrictlyReady) {
    const n = app.warning_issue_count ?? 0;
    return {
      kind: "warning",
      categoryLabel: "Warning review",
      description: `Review ${n} flagged warning${n === 1 ? "" : "s"} before finalizing your packet.`,
      message: `Review ${n} warning${n === 1 ? "" : "s"} in ${app.title}`,
    };
  }
  if (
    typeof app.confirmed_requirement_count === "number" &&
    app.confirmed_requirement_count > 0 &&
    typeof app.document_count === "number" &&
    app.document_count < app.confirmed_requirement_count
  ) {
    const missing = app.confirmed_requirement_count - app.document_count;
    return {
      kind: "preparation",
      categoryLabel: "Documents missing",
      description: `Upload ${missing} remaining confirmed document${missing === 1 ? "" : "s"} to prepare for verification.`,
      message: `Upload ${missing} remaining document${missing === 1 ? "" : "s"} for ${app.title}`,
    };
  }
  if (!classified.isStrictlyReady && app.latest_readiness_score == null) {
    return {
      kind: "preparation",
      categoryLabel: "Verification pending",
      description:
        "Your confirmed documents are ready for a deterministic readiness check.",
      message: `Run verification for ${app.title}`,
    };
  }
  return null;
}

export function formatPendingActionCount(count: number): string {
  if (count <= 0) return "No pending actions";
  if (count === 1) return "One pending action";
  return `${count} pending actions`;
}

export function formatMonthDay(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) {
    return "Date unavailable";
  }
  const nowYear = new Date().getFullYear();
  if (parsed.getFullYear() === nowYear) {
    return parsed.toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
    });
  }
  return parsed.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

/**
 * Computes the complete Dashboard command-centre snapshot from real
 * `ApplicationSummary[]` records without fabricating activity logs or
 * duplicating the featured resume application inside "Needs your attention".
 */
export function buildDashboardOverview(
  applications: readonly ApplicationSummary[],
): DashboardOverviewData {
  const classifiedList = applications.map((app) => ({
    app,
    classified: classifyApplicationStatus(app),
    action: resolveResumeAction(app),
  }));

  const readyCount = classifiedList.filter(
    (entry) => entry.classified.isStrictlyReady,
  ).length;
  const totalCount = applications.length;
  const inProgressCount = Math.max(0, totalCount - readyCount);

  const unfinished = classifiedList
    .filter((entry) => !entry.classified.isStrictlyReady)
    .sort((a, b) => {
      const pDiff =
        priorityScoreForResume(a.app, a.classified) -
        priorityScoreForResume(b.app, b.classified);
      if (pDiff !== 0) return pDiff;
      return (
        new Date(b.app.updated_at).getTime() -
        new Date(a.app.updated_at).getTime()
      );
    });

  const featured = unfinished[0] ?? null;
  const resumeTarget = featured
    ? {
        app: featured.app,
        ...describeNextStep(featured.app, featured.classified, featured.action),
        action: featured.action,
      }
    : null;

  const attentionItems: DashboardAttentionItem[] = [];
  for (const entry of unfinished) {
    // Never duplicate the featured resume application's task in Needs your attention
    if (featured && entry.app.id === featured.app.id) {
      continue;
    }
    const detail = buildAttentionMessage(entry.app, entry.classified);
    if (!detail) continue;
    attentionItems.push({
      id: `attn-${entry.app.id}`,
      appId: entry.app.id,
      appTitle: entry.app.title,
      kind: detail.kind,
      categoryLabel: detail.categoryLabel,
      description: detail.description,
      message: detail.message,
      action: entry.action,
    });
  }

  const recentUpdates: DashboardRecentUpdate[] = [...classifiedList]
    .sort(
      (a, b) =>
        new Date(b.app.updated_at).getTime() -
        new Date(a.app.updated_at).getTime(),
    )
    .slice(0, 3)
    .map((entry) => ({
      appId: entry.app.id,
      appTitle: entry.app.title,
      statusLabel: entry.classified.label,
      statusTone: entry.classified.tone,
      findingNote: entry.classified.findingNote,
      updatedAt: entry.app.updated_at,
      href: `/dashboard/applications/${entry.app.id}`,
    }));

  return {
    totalCount,
    readyCount,
    inProgressCount,
    resumeTarget,
    attentionItems,
    recentUpdates,
  };
}
