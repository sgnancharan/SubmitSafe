import type { ApplicationSummary } from "./server-queries";

export type WorkspaceResumeTab =
  | "checklist"
  | "documents"
  | "requirements"
  | "analysis"
  | "fixes";

export interface ResumeAction {
  label: string;
  tab: WorkspaceResumeTab;
  href: string;
  isPrimary: boolean;
}

/**
 * Shared deterministic resolver deciding the single best "resume" destination
 * on Dashboard / Applications cards strictly from real backend-supported fields.
 *
 * Never initiates verification automatically, never invents missing stats,
 * and never reports Ready when stale, blocking, incomplete, or unavailable.
 */
export function resolveResumeAction(
  app: Partial<ApplicationSummary> & {
    id: string;
    latest_run_is_stale?: boolean | null;
  },
): ResumeAction {
  const baseHref = `/dashboard/applications/${app.id}`;
  const to = (tab: WorkspaceResumeTab, label: string, isPrimary = true): ResumeAction => ({
    label,
    tab,
    href: `${baseHref}?tab=${tab}`,
    isPrimary,
  });

  // Unavailable detailed counts -> neutral resume into checklist
  const confirmed = app.confirmed_requirement_count;
  const docCount = app.document_count;
  if (
    confirmed === undefined ||
    confirmed === null ||
    docCount === undefined ||
    docCount === null
  ) {
    return to("checklist", "Continue application", false);
  }

  // New application or zero confirmed requirements
  if (confirmed === 0) {
    return to("requirements", "Review requirements");
  }

  // Explicitly stale verification run
  if (app.latest_run_is_stale === true) {
    return to("analysis", "Revalidate application");
  }

  const hasClassifiedCounts =
    typeof app.blocking_issue_count === "number" ||
    typeof app.warning_issue_count === "number";
  const blocking = app.blocking_issue_count ?? 0;
  const warnings = app.warning_issue_count ?? 0;

  if (hasClassifiedCounts) {
    if (blocking > 0) {
      return to("fixes", "Review identified issues");
    }
    if (docCount < confirmed) {
      return to("checklist", "Upload missing documents");
    }
    if (
      app.latest_overall_readiness === "ready" &&
      app.latest_run_is_stale === false
    ) {
      return to("analysis", "View latest report", false);
    }
    if (warnings > 0) {
      return to("fixes", "Review warnings");
    }
  } else {
    // Open issues reported on the active run (when severity breakdown unavailable)
    if ((app.open_issue_count ?? 0) > 0) {
      return to("fixes", "Review identified issues");
    }

    // Confirmed items still missing uploads
    if (docCount < confirmed) {
      return to("checklist", "Upload missing documents");
    }
  }

  // Documents present without a completed fresh run
  if (app.status === "verifying") {
    return to("analysis", "Continue verification");
  }

  if (
    app.latest_overall_readiness === "ready" &&
    app.latest_run_is_stale === false &&
    (app.open_issue_count ?? 0) === 0
  ) {
    return to("analysis", "View latest report", false);
  }

  if (app.latest_readiness_score === null || app.latest_readiness_score === undefined) {
    return to("analysis", "Continue verification");
  }

  return to("checklist", "Continue application", false);
}
