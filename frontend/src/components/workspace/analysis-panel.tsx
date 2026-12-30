"use client";

import {
  AlertTriangle,
  ArrowRight,
  ChevronDown,
  History,
  Loader2,
  Play,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import * as React from "react";
import { cn } from "cn";
import {
  EmptyStatePanel,
  ErrorStateBanner,
  ReadinessScorePanel,
  StatusPill,
} from "@/components/design-system";
import { getBrowserEdgeClient } from "@/lib/api/browser-edge-client";
import type {
  FindingSeverity,
  VerificationFindingDto,
} from "@/lib/api/edge-client";
import { runAnalysisWithContinuation } from "@/lib/workspace/analysis-continuation";
import type { ChecklistSummaryViewModel } from "@/lib/workspace/checklist-adapter";
import { FINDING_CATEGORY_LABELS } from "@/lib/workspace/findings-helpers";
import {
  computeCheckSummary,
  deriveDisplayedReadiness,
  filterAndSortFindings,
  formatRevalidationError,
  resolveCrossDocumentEvidence,
  REVIEW_STATUS_META,
  SEVERITY_META,
  WHY_IT_MATTERS,
} from "@/lib/workspace/readiness-helpers";
import type {
  VerificationRunSummary,
  WorkspaceDocumentSummary,
} from "@/lib/workspace/server-queries";

interface AnalysisPanelProps {
  applicationId: string;
  applicationTitle?: string;
  runs: VerificationRunSummary[];
  findings: VerificationFindingDto[];
  documents?: WorkspaceDocumentSummary[];
  checklistSummary?: ChecklistSummaryViewModel;
  hasConfirmedRequirements: boolean;
  onAnalysisComplete: () => void;
  onNavigateTab?: (tab: "checklist" | "requirements" | "fixes") => void;
}

export function AnalysisPanel({
  applicationId,
  applicationTitle = "Application",
  runs,
  findings,
  documents = [],
  checklistSummary,
  hasConfirmedRequirements,
  onAnalysisComplete,
  onNavigateTab,
}: AnalysisPanelProps) {
  const [runningMode, setRunningMode] = React.useState<
    "analyze" | "revalidate" | null
  >(null);
  const [progressNote, setProgressNote] = React.useState<string | null>(null);
  const [continuationPause, setContinuationPause] = React.useState<{
    message: string;
  } | null>(null);
  const [errorState, setErrorState] = React.useState<{
    title: string;
    message: string;
    retryable: boolean;
  } | null>(null);
  const [query, setQuery] = React.useState("");
  const [severityFilter, setSeverityFilter] = React.useState<
    "all" | FindingSeverity
  >("all");
  const [expandedId, setExpandedId] = React.useState<string | null>(null);
  const inFlightRef = React.useRef(false);

  const activeRun = runs.find((r) => !r.is_stale) ?? runs[0] ?? null;
  const scoreComponents = activeRun?.score_breakdown?.components ?? [];
  const scoreValue =
    activeRun?.readiness_score ?? activeRun?.score_breakdown?.total ?? null;

  const displayedReadiness = activeRun
    ? deriveDisplayedReadiness(activeRun, findings)
    : null;
  const checkCounts = computeCheckSummary({
    run: activeRun,
    findings,
    checklistSummary,
  });

  const filteredFindings = React.useMemo(
    () =>
      filterAndSortFindings(findings, {
        query,
        severityFilter,
        statusFilter: "all",
      }),
    [findings, query, severityFilter],
  );

  async function handleRun(mode: "analyze" | "revalidate") {
    if (inFlightRef.current || runningMode !== null) {
      return;
    }
    inFlightRef.current = true;
    setErrorState(null);
    setContinuationPause(null);
    setProgressNote(null);
    setRunningMode(mode);

    try {
      const client = getBrowserEdgeClient();
      const outcome = await runAnalysisWithContinuation({
        client,
        mode,
        applicationId,
        ...(mode === "revalidate" ? { invalidationReason: "manual" } : {}),
        onProgress: (p) => {
          setProgressNote(
            `Processed ${p.completedDocuments} of ${p.totalDocuments} documents — continuing…`,
          );
        },
      });

      if (!outcome.completed) {
        onAnalysisComplete();
        const completedCount = Math.max(
          0,
          outcome.continuation.totalDocuments -
            outcome.continuation.remainingDocumentCount,
        );
        setContinuationPause({
          message: `Processed ${completedCount} of ${outcome.continuation.totalDocuments} documents. ${outcome.continuation.remainingDocumentCount} document(s) remain — continue to finalize the updated report.`,
        });
        return;
      }

      onAnalysisComplete();
    } catch (err) {
      setErrorState(formatRevalidationError(err));
    } finally {
      inFlightRef.current = false;
      setProgressNote(null);
      setRunningMode(null);
    }
  }

  const nextAction: {
    label: string;
    desc: string;
    kind: "revalidate" | "tab";
    tab?: "checklist" | "requirements" | "fixes";
  } | null = !hasConfirmedRequirements
    ? {
        label: "Review requirements",
        desc: "Confirm at least one requirement before running readiness verification.",
        kind: "tab",
        tab: "requirements",
      }
    : activeRun?.is_stale
      ? {
          label: "Revalidate application",
          desc: "A document or confirmed rule changed since the last run. Revalidate to refresh scores and findings.",
          kind: "revalidate",
        }
      : checkCounts.failedChecks > 0 || checkCounts.warningChecks > 0
        ? {
            label: "Open Smart Fix Center",
            desc: `${checkCounts.failedChecks + checkCounts.warningChecks} open finding${checkCounts.failedChecks + checkCounts.warningChecks === 1 ? "" : "s"} need attention before submitting.`,
            kind: "tab",
            tab: "fixes",
          }
        : checkCounts.missingDocs > 0
          ? {
              label: "Upload missing documents",
              desc: `${checkCounts.missingDocs} confirmed document${checkCounts.missingDocs === 1 ? "" : "s"} still need to be uploaded.`,
              kind: "tab",
              tab: "checklist",
            }
          : null;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2 text-xs text-ink-subtle">
            <span>{applicationTitle}</span>
            {activeRun ? (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-mono text-[11px]">
                  Last run{" "}
                  {new Date(activeRun.created_at).toLocaleString("en-US", {
                    month: "short",
                    day: "numeric",
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </span>
              </>
            ) : null}
          </div>
          <h1 className="text-3xl font-bold tracking-[-0.03em] text-ink sm:text-[34px]">
            Readiness{" "}
            <span className="font-serif text-[1.1em] font-normal italic text-electric">
              report
            </span>
          </h1>
          <p className="text-sm text-ink-muted">
            Deterministic checks against confirmed requirements — not a
            probability or guarantee of acceptance.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {runs.length > 0 ? (
            <button
              type="button"
              disabled={runningMode !== null || !hasConfirmedRequirements}
              onClick={() => void handleRun("revalidate")}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-rule-strong bg-card px-3.5 text-xs font-semibold text-ink ss-transition hover:border-ink disabled:cursor-not-allowed disabled:opacity-50"
            >
              {runningMode === "revalidate" ? (
                <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <RefreshCw className="size-3.5" aria-hidden="true" />
              )}
              {runningMode === "revalidate"
                ? "Revalidating..."
                : "Revalidate"}
            </button>
          ) : null}

          <button
            type="button"
            disabled={runningMode !== null || !hasConfirmedRequirements}
            onClick={() => void handleRun("analyze")}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-electric px-3.5 text-xs font-semibold text-white ss-transition hover:bg-electric-hover disabled:cursor-not-allowed disabled:opacity-50"
          >
            {runningMode === "analyze" ? (
              <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Play className="size-3.5" aria-hidden="true" />
            )}
            {runningMode === "analyze"
              ? "Analyzing..."
              : "Run readiness analysis"}
          </button>
        </div>
      </div>

      {progressNote ? (
        <div
          role="status"
          className="flex items-center gap-2 rounded-xl border border-rule bg-porcelain-subtle px-4 py-2.5 text-xs font-medium text-ink"
        >
          <Loader2
            className="size-3.5 shrink-0 animate-spin text-electric"
            aria-hidden="true"
          />
          <span>{progressNote}</span>
        </div>
      ) : null}

      {continuationPause ? (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rule-strong bg-porcelain-subtle px-4 py-3 text-xs"
        >
          <div className="space-y-0.5">
            <p className="font-semibold text-ink">
              Verification paused with partial progress
            </p>
            <p className="text-ink-muted">{continuationPause.message}</p>
          </div>
          <button
            type="button"
            disabled={runningMode !== null}
            onClick={() =>
              void handleRun(runs.length > 0 ? "revalidate" : "analyze")
            }
            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-electric px-3 font-semibold text-white ss-transition hover:bg-electric-hover disabled:opacity-50"
          >
            Continue verification
          </button>
        </div>
      ) : null}

      {/* Revalidation / Analysis Error (preserves prior report) */}
      {errorState ? (
        <ErrorStateBanner
          title={errorState.title}
          message={errorState.message}
          onRetry={
            errorState.retryable
              ? () => void handleRun(runs.length > 0 ? "revalidate" : "analyze")
              : undefined
          }
        />
      ) : null}

      {/* Stale Verification Warning */}
      {activeRun?.is_stale ? (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-warning-border bg-warning-bg px-4 py-3.5 text-xs"
        >
          <div className="flex items-start gap-2.5">
            <AlertTriangle
              className="mt-0.5 size-4 shrink-0 text-warning"
              aria-hidden="true"
            />
            <div className="space-y-0.5">
              <p className="font-semibold text-warning">
                Verification result is stale
              </p>
              <p className="text-ink-muted">
                Documents or confirmed requirements changed after this run. The
                score below is historical only — revalidate for updated results.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={runningMode !== null || !hasConfirmedRequirements}
            onClick={() => void handleRun("revalidate")}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-warning-border bg-card px-3 font-semibold text-warning ss-transition hover:bg-porcelain disabled:opacity-50"
          >
            <RefreshCw className="size-3.5" aria-hidden="true" />
            Revalidate now
          </button>
        </div>
      ) : null}

      {/* No confirmed requirements notice */}
      {!hasConfirmedRequirements ? (
        <div className="flex items-start gap-2.5 rounded-xl border border-rule-strong bg-porcelain-recessed px-4 py-3 text-xs text-ink-muted">
          <ShieldAlert
            className="mt-0.5 size-4 shrink-0 text-ink-subtle"
            aria-hidden="true"
          />
          <span>
            Confirm at least one requirement in the Requirements tab to enable
            readiness analysis.
          </span>
        </div>
      ) : null}

      {/* Empty state when no verification run exists yet */}
      {!activeRun ? (
        <EmptyStatePanel
          title="No readiness report recorded yet"
          description="Confirm your official requirements, upload your documents privately, and run readiness analysis to generate a deterministic report."
          action={
            hasConfirmedRequirements ? (
              <button
                type="button"
                disabled={runningMode !== null}
                onClick={() => void handleRun("analyze")}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-electric px-4 text-xs font-semibold text-white hover:bg-electric-hover disabled:opacity-50"
              >
                <Play className="size-3.5" aria-hidden="true" />
                Run first analysis
              </button>
            ) : onNavigateTab ? (
              <button
                type="button"
                onClick={() => onNavigateTab("requirements")}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-electric px-4 text-xs font-semibold text-white hover:bg-electric-hover"
              >
                Review requirements
                <ArrowRight className="size-3.5" aria-hidden="true" />
              </button>
            ) : undefined
          }
        />
      ) : (
        <>
          {/* Score Overview */}
          <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_280px]">
            {scoreValue !== null ? (
              <ReadinessScorePanel
                total={scoreValue}
                max={activeRun.score_breakdown?.max ?? 100}
                readinessLabel={displayedReadiness?.label ?? "Pending"}
                readinessTone={
                  displayedReadiness?.tone === "ok" ||
                  displayedReadiness?.tone === "err" ||
                  displayedReadiness?.tone === "info"
                    ? displayedReadiness.tone
                    : "warn"
                }
                components={scoreComponents}
              />
            ) : (
              <div className="flex flex-col justify-between gap-4 rounded-xl border border-rule-strong bg-card p-5 shadow-[var(--shadow-paper)]">
                <div className="space-y-2">
                  <span className="font-mono text-[11px] uppercase tracking-[0.06em] text-ink-subtle">
                    Checklist readiness status
                  </span>
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span className="text-2xl font-bold text-ink">
                      Score unavailable
                    </span>
                    <StatusPill
                      tone={displayedReadiness?.tone ?? "neutral"}
                      showDot
                    >
                      {displayedReadiness?.label ?? "Pending"}
                    </StatusPill>
                  </div>
                  <p className="text-xs leading-relaxed text-ink-muted">
                    {activeRun.summary ||
                      "No persisted numeric score breakdown was returned on this run."}
                  </p>
                </div>
                <p className="border-t border-rule pt-3 text-xs text-ink-subtle">
                  Reflects deterministic checklist rules only —{" "}
                  <strong className="text-ink">not</strong> a probability of
                  application approval.
                </p>
              </div>
            )}

            {/* Factual Check Counts Card */}
            <div className="flex flex-col justify-between gap-4 rounded-xl border border-rule-strong bg-card p-5 shadow-[var(--shadow-paper)]">
              <div className="space-y-3">
                <h2 className="font-mono text-[11px] uppercase tracking-[0.06em] text-ink-subtle">
                  Check summary
                </h2>
                <dl className="space-y-2.5 text-xs">
                  <div className="flex items-center justify-between border-b border-rule pb-2">
                    <dt className="text-ink-muted">Passed documents</dt>
                    <dd className="font-mono font-semibold text-success tabular-nums">
                      {checkCounts.passedDocs}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between border-b border-rule pb-2">
                    <dt className="text-ink-muted">Failed checks</dt>
                    <dd className="font-mono font-semibold text-error tabular-nums">
                      {checkCounts.failedChecks}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between border-b border-rule pb-2">
                    <dt className="text-ink-muted">Warnings</dt>
                    <dd className="font-mono font-semibold text-warning tabular-nums">
                      {checkCounts.warningChecks}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between border-b border-rule pb-2">
                    <dt className="text-ink-muted">Unverified / unreadable</dt>
                    <dd className="font-mono font-semibold text-ink tabular-nums">
                      {checkCounts.unverifiedChecks}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between">
                    <dt className="text-ink-muted">Missing documents</dt>
                    <dd className="font-mono font-semibold text-ink tabular-nums">
                      {checkCounts.missingDocs}
                    </dd>
                  </div>
                </dl>
              </div>

              {activeRun.is_stale ? (
                <p className="text-[11px] text-warning">
                  Passed count is 0 while this run is stale.
                </p>
              ) : null}
            </div>
          </div>

          {/* Recommended Next Action */}
          {nextAction ? (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-electric-tint bg-electric-wash/75 px-5 py-4 text-xs">
              <div className="space-y-0.5">
                <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.06em] text-electric">
                  Recommended next action
                </p>
                <p className="text-sm font-semibold text-ink">
                  {nextAction.desc}
                </p>
              </div>
              {nextAction.kind === "revalidate" ? (
                <button
                  type="button"
                  disabled={runningMode !== null}
                  onClick={() => void handleRun("revalidate")}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-electric px-4 text-xs font-semibold text-white hover:bg-electric-hover disabled:opacity-50"
                >
                  {nextAction.label}
                  <ArrowRight className="size-3.5" aria-hidden="true" />
                </button>
              ) : onNavigateTab && nextAction.tab ? (
                <button
                  type="button"
                  onClick={() => onNavigateTab(nextAction.tab!)}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-electric px-4 text-xs font-semibold text-white hover:bg-electric-hover"
                >
                  {nextAction.label}
                  <ArrowRight className="size-3.5" aria-hidden="true" />
                </button>
              ) : null}
            </div>
          ) : null}

          {/* Verification Breakdown */}
          <section className="space-y-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <h2 className="text-base font-bold tracking-tight text-ink">
                Verification breakdown{" "}
                <span className="font-mono text-xs font-normal text-ink-subtle">
                  ({filteredFindings.length}
                  {filteredFindings.length !== findings.length
                    ? ` of ${findings.length}`
                    : ""}
                  )
                </span>
              </h2>
            </div>

            {findings.length === 0 && !activeRun.is_stale ? (
              <div className="flex items-start gap-3 rounded-xl border border-success-border bg-success-bg px-5 py-4 text-sm text-ink">
                <ShieldCheck
                  className="mt-0.5 size-4 shrink-0 text-success"
                  aria-hidden="true"
                />
                <div className="space-y-0.5">
                  <p className="font-semibold text-success">
                    No issues reported on confirmed checks
                  </p>
                  <p className="text-xs text-ink-muted">
                    Every confirmed rule passed on this verification run. Always
                    review your portal&apos;s official instructions before final
                    submission.
                  </p>
                </div>
              </div>
            ) : (
              <>
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="relative w-full sm:max-w-xs">
                    <Search
                      className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-subtle"
                      aria-hidden="true"
                    />
                    <input
                      type="search"
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      placeholder="Filter findings..."
                      aria-label="Filter verification findings"
                      className="h-9 w-full rounded-lg border border-rule-strong bg-card pl-9 pr-3 text-sm text-ink placeholder:text-ink-subtle outline-none focus:border-electric focus:ring-3 focus:ring-electric-tint"
                    />
                  </div>
                  <div
                    className="flex flex-wrap gap-1.5"
                    role="group"
                    aria-label="Filter by severity"
                  >
                    {(
                      ["all", "critical", "error", "warning", "info"] as const
                    ).map((sev) => (
                      <button
                        key={sev}
                        type="button"
                        onClick={() => setSeverityFilter(sev)}
                        className={cn(
                          "rounded-full border px-3 py-1 text-xs font-medium capitalize ss-transition",
                          severityFilter === sev
                            ? "border-electric bg-electric text-white"
                            : "border-rule-strong bg-card text-ink-muted hover:border-ink hover:text-ink",
                        )}
                      >
                        {sev}
                      </button>
                    ))}
                  </div>
                </div>

                {filteredFindings.length === 0 ? (
                  <EmptyStatePanel
                    title="No findings match this filter"
                    description="Clear search or switch severity filter back to All."
                  />
                ) : (
                  <div className="space-y-2.5">
                    {filteredFindings.map((finding) => {
                      const sevMeta = SEVERITY_META[finding.severity];
                      const revMeta =
                        REVIEW_STATUS_META[finding.user_review_status];
                      const isExpanded = expandedId === finding.id;
                      const affectedDoc = finding.document_id
                        ? documents.find((d) => d.id === finding.document_id)
                        : null;
                      const crossEv = resolveCrossDocumentEvidence(
                        finding,
                        documents,
                      );

                      return (
                        <article
                          key={finding.id}
                          className="overflow-hidden rounded-xl border border-rule-strong bg-card"
                        >
                          <button
                            type="button"
                            aria-expanded={isExpanded}
                            onClick={() =>
                              setExpandedId(isExpanded ? null : finding.id)
                            }
                            className="flex w-full items-start justify-between gap-3 px-4 py-3.5 text-left ss-transition hover:bg-porcelain-subtle sm:px-5"
                          >
                            <div className="min-w-0 flex-1 space-y-1.5">
                              <div className="flex flex-wrap items-center gap-2">
                                <StatusPill tone={sevMeta.tone} showDot>
                                  {sevMeta.label}
                                </StatusPill>
                                <StatusPill tone="neutral">
                                  {FINDING_CATEGORY_LABELS[
                                    finding.finding_type
                                  ] ?? finding.finding_type}
                                </StatusPill>
                                <StatusPill tone={revMeta.tone}>
                                  {revMeta.label}
                                </StatusPill>
                              </div>
                              <p className="text-sm font-semibold text-ink">
                                {finding.description}
                              </p>
                              {affectedDoc ? (
                                <p className="font-mono text-[11px] text-ink-subtle">
                                  Affected file: {affectedDoc.original_filename}
                                </p>
                              ) : null}
                            </div>
                            <ChevronDown
                              className={cn(
                                "mt-1 size-4 shrink-0 text-ink-muted transition-transform",
                                isExpanded && "rotate-180",
                              )}
                              aria-hidden="true"
                            />
                          </button>

                          {isExpanded ? (
                            <div className="space-y-3 border-t border-rule bg-porcelain-subtle px-4 py-4 text-xs sm:px-5">
                              <p className="leading-relaxed text-ink-muted">
                                <strong className="text-ink">
                                  Why it matters:{" "}
                                </strong>
                                {WHY_IT_MATTERS[finding.finding_type]}
                              </p>

                              {crossEv ? (
                                <div className="grid gap-2 sm:grid-cols-2">
                                  <div className="rounded-lg border border-rule-strong bg-card p-3">
                                    <div className="font-mono text-[10px] uppercase text-ink-subtle">
                                      {crossEv.referenceDocumentName}
                                    </div>
                                    <div className="mt-1 font-semibold text-ink">
                                      {crossEv.referenceValue ??
                                        "Value unavailable in extraction"}
                                    </div>
                                  </div>
                                  <div className="rounded-lg border border-warning-border bg-warning-bg p-3">
                                    <div className="font-mono text-[10px] uppercase text-warning">
                                      {crossEv.mismatchedDocumentName}
                                    </div>
                                    <div className="mt-1 font-semibold text-ink">
                                      {crossEv.mismatchedValue ??
                                        "Value unavailable in extraction"}
                                    </div>
                                  </div>
                                </div>
                              ) : null}

                              {finding.suggested_action ? (
                                <div className="rounded-lg border border-electric-tint bg-electric-wash px-3.5 py-2.5 text-ink">
                                  <strong className="text-electric">
                                    Recommended action:{" "}
                                  </strong>
                                  {finding.suggested_action}
                                </div>
                              ) : null}

                              {Object.keys(finding.evidence ?? {}).length >
                              0 ? (
                                <details className="pt-1">
                                  <summary className="cursor-pointer font-mono text-[10.5px] text-ink-subtle hover:text-ink">
                                    Technical evidence payload
                                  </summary>
                                  <pre className="mt-2 overflow-x-auto rounded-lg border border-rule bg-card px-3 py-2 font-mono text-[10.5px] text-ink-muted">
                                    {JSON.stringify(finding.evidence, null, 2)}
                                  </pre>
                                </details>
                              ) : null}

                              {onNavigateTab ? (
                                <button
                                  type="button"
                                  onClick={() => onNavigateTab("fixes")}
                                  className="inline-flex items-center gap-1 font-semibold text-electric hover:underline"
                                >
                                  Resolve in Smart Fix Center
                                  <ArrowRight
                                    className="size-3"
                                    aria-hidden="true"
                                  />
                                </button>
                              ) : null}
                            </div>
                          ) : null}
                        </article>
                      );
                    })}
                  </div>
                )}
              </>
            )}
          </section>

          {/* Historical Runs */}
          {runs.length > 0 ? (
            <section className="space-y-3 rounded-xl border border-rule-strong bg-card p-5">
              <div className="flex items-center gap-2">
                <History
                  className="size-4 text-electric"
                  aria-hidden="true"
                />
                <h2 className="text-sm font-bold text-ink">
                  Historical verification runs ({runs.length})
                </h2>
              </div>
              <div className="space-y-2">
                {runs.map((run) => {
                  const meta = deriveDisplayedReadiness(run, []);
                  return (
                    <div
                      key={run.id}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-rule bg-porcelain-subtle px-4 py-2.5 text-xs"
                    >
                      <div className="space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <StatusPill tone={meta.tone} showDot>
                            {meta.label}
                          </StatusPill>
                          {run.readiness_score !== null ? (
                            <span className="font-mono font-semibold text-ink tabular-nums">
                              {run.readiness_score}/100
                            </span>
                          ) : null}
                          <StatusPill
                            tone={run.is_stale ? "warn" : "neutral"}
                          >
                            {run.is_stale ? "Superseded / stale" : "Current"}
                          </StatusPill>
                        </div>
                        {run.summary ? (
                          <p className="text-ink-muted">{run.summary}</p>
                        ) : null}
                      </div>
                      <span className="font-mono text-[11px] text-ink-subtle">
                        {new Date(run.created_at).toLocaleString("en-US", {
                          month: "short",
                          day: "numeric",
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </span>
                    </div>
                  );
                })}
              </div>
            </section>
          ) : null}
        </>
      )}
    </div>
  );
}
