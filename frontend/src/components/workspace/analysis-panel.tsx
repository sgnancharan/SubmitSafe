"use client";

import { History, Play, RefreshCw, ShieldAlert } from "lucide-react";
import * as React from "react";
import { FormStatusBanner } from "@/components/auth/form-feedback";
import {
  ApplicationStatusBadge,
  ReviewStatusBadge,
  SeverityBadge,
} from "@/components/workspace/status-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { getBrowserEdgeClient } from "@/lib/api/browser-edge-client";
import {
  EdgeFunctionError,
  type VerificationFindingDto,
} from "@/lib/api/edge-client";
import { FINDING_CATEGORY_LABELS } from "@/lib/workspace/findings-helpers";
import type { VerificationRunSummary } from "@/lib/workspace/server-queries";

interface AnalysisPanelProps {
  applicationId: string;
  runs: VerificationRunSummary[];
  findings: VerificationFindingDto[];
  hasConfirmedRequirements: boolean;
  onAnalysisComplete: () => void;
}

export function AnalysisPanel({
  applicationId,
  runs,
  findings,
  hasConfirmedRequirements,
  onAnalysisComplete,
}: AnalysisPanelProps) {
  const [runningMode, setRunningMode] = React.useState<
    "analyze" | "revalidate" | null
  >(null);
  const [errorBanner, setErrorBanner] = React.useState<string | undefined>();

  const activeRun = runs.find((r) => !r.is_stale) ?? runs[0] ?? null;
  const scoreComponents = activeRun?.score_breakdown?.components ?? [];
  const scoreValue =
    activeRun?.readiness_score ?? activeRun?.score_breakdown?.total ?? null;

  async function handleRun(mode: "analyze" | "revalidate") {
    if (runningMode !== null) {
      return;
    }
    setErrorBanner(undefined);
    setRunningMode(mode);

    try {
      const client = getBrowserEdgeClient();
      if (mode === "analyze") {
        await client.analyzeApplication({ applicationId });
      } else {
        await client.revalidateApplication({
          applicationId,
          invalidationReason: "manual",
        });
      }
      onAnalysisComplete();
    } catch (err) {
      setErrorBanner(
        err instanceof EdgeFunctionError
          ? err.message
          : "Unable to complete analysis. Confirm Edge Functions and migration 0004 are deployed.",
      );
    } finally {
      setRunningMode(null);
    }
  }

  return (
    <div className="space-y-6">
      {errorBanner ? (
        <FormStatusBanner variant="error" message={errorBanner} />
      ) : null}

      <Card className="border border-border/80 bg-card/90">
        <CardHeader className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1">
            <CardTitle className="text-base">
              Deterministic Readiness Verification
            </CardTitle>
            <CardDescription className="text-xs">
              Evaluates uploaded documents strictly against confirmed
              requirements and computes a reproducible readiness score.
            </CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              disabled={runningMode !== null || !hasConfirmedRequirements}
              onClick={() => void handleRun("analyze")}
              className="gap-1.5"
            >
              <Play className="size-3.5" aria-hidden="true" />
              {runningMode === "analyze"
                ? "Analyzing..."
                : "Run Readiness Analysis"}
            </Button>
            {runs.length > 0 ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={runningMode !== null || !hasConfirmedRequirements}
                onClick={() => void handleRun("revalidate")}
                className="gap-1.5"
              >
                <RefreshCw className="size-3.5" aria-hidden="true" />
                {runningMode === "revalidate"
                  ? "Revalidating..."
                  : "Revalidate"}
              </Button>
            ) : null}
          </div>
        </CardHeader>

        <CardContent className="space-y-6">
          {!activeRun ? (
            <p className="rounded-lg border border-border/70 bg-background/40 px-4 py-6 text-center text-sm text-muted-foreground">
              No verification run recorded yet. Confirm your requirements,
              upload your documents, and run readiness analysis.
            </p>
          ) : (
            <>
              <div className="grid gap-4 md:grid-cols-[200px_1fr]">
                <div className="flex flex-col justify-between rounded-xl border border-border/80 bg-background/45 p-4">
                  <div className="space-y-1">
                    <span className="text-xs uppercase tracking-wider text-muted-foreground">
                      Readiness Score
                    </span>
                    <div className="text-3xl font-semibold tracking-tight">
                      {scoreValue !== null ? `${scoreValue}/100` : "—"}
                    </div>
                  </div>
                  <div className="pt-3">
                    <ApplicationStatusBadge
                      status={activeRun.overall_readiness}
                    />
                  </div>
                </div>

                <div className="space-y-3 rounded-xl border border-border/80 bg-background/45 p-4">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-foreground">
                      Score Breakdown
                    </span>
                    {activeRun.is_stale ? (
                      <Badge className="border-amber-500/40 bg-amber-500/15 text-amber-300">
                        Stale — Revalidate Needed
                      </Badge>
                    ) : null}
                  </div>
                  {scoreComponents.length > 0 ? (
                    <div className="space-y-2.5">
                      {scoreComponents.map((comp) => {
                        const pct = comp.maxScore > 0
                          ? Math.round((comp.score / comp.maxScore) * 100)
                          : 0;
                        return (
                          <div key={comp.key} className="space-y-1">
                            <div className="flex items-center justify-between text-xs">
                              <span className="font-medium text-foreground">
                                {comp.label}
                              </span>
                              <span className="font-mono text-muted-foreground">
                                {comp.score}/{comp.maxScore}
                              </span>
                            </div>
                            <div className="h-1.5 w-full overflow-hidden rounded-full bg-secondary">
                              <div
                                className="h-full bg-primary transition-all"
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                            <p className="text-[11px] text-muted-foreground">
                              {comp.details}
                            </p>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <p className="text-xs text-muted-foreground">
                      {activeRun.summary || "Verification summary recorded."}
                    </p>
                  )}
                </div>
              </div>

              <p className="text-xs text-muted-foreground">
                Informational readiness check only; SUBMITSAFE does not
                guarantee official acceptance or legal validity.
              </p>

              <div className="space-y-3">
                <h3 className="text-sm font-semibold">
                  Verification Findings ({findings.length})
                </h3>
                {findings.length === 0 ? (
                  <p className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-200">
                    All confirmed requirements passed without findings on this
                    verification run.
                  </p>
                ) : (
                  <div className="space-y-3">
                    {findings.map((finding) => (
                      <div
                        key={finding.id}
                        className="space-y-2 rounded-xl border border-border/75 bg-background/45 p-4"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <SeverityBadge severity={finding.severity} />
                            <Badge variant="outline">
                              {FINDING_CATEGORY_LABELS[finding.finding_type] ??
                                finding.finding_type}
                            </Badge>
                          </div>
                          <ReviewStatusBadge
                            status={finding.user_review_status}
                          />
                        </div>
                        <p className="text-sm text-foreground">
                          {finding.description}
                        </p>
                        {Object.keys(finding.evidence ?? {}).length > 0 ? (
                          <pre className="overflow-x-auto rounded-lg border border-border/60 bg-background/70 px-3 py-2 font-mono text-[11px] text-muted-foreground">
                            {JSON.stringify(finding.evidence, null, 2)}
                          </pre>
                        ) : null}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
        </CardContent>
      </Card>

      {runs.length > 0 ? (
        <Card className="border border-border/80 bg-card/90">
          <CardHeader className="space-y-1">
            <div className="flex items-center gap-2">
              <History className="size-4 text-primary" aria-hidden="true" />
              <CardTitle className="text-base">
                Historical Verification Runs ({runs.length})
              </CardTitle>
            </div>
            <CardDescription className="text-xs">
              Previous runs are preserved for auditability when documents are
              replaced or revalidated.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2.5">
            {runs.map((run) => (
              <div
                key={run.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border/70 bg-background/45 px-4 py-3 text-xs"
              >
                <div className="space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <ApplicationStatusBadge status={run.overall_readiness} />
                    {run.readiness_score !== null ? (
                      <span className="font-mono font-medium text-foreground">
                        {run.readiness_score}/100
                      </span>
                    ) : null}
                    {run.is_stale ? (
                      <Badge variant="outline">Superseded / Stale</Badge>
                    ) : (
                      <Badge variant="secondary">Current</Badge>
                    )}
                  </div>
                  <p className="text-muted-foreground">{run.summary}</p>
                </div>
                <span className="text-muted-foreground">
                  {new Date(run.created_at).toLocaleString("en-US", {
                    month: "short",
                    day: "numeric",
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </span>
              </div>
            ))}
          </CardContent>
        </Card>
      ) : null}

      {!hasConfirmedRequirements ? (
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <ShieldAlert className="size-3.5" aria-hidden="true" />
          <span>
            Confirm at least one requirement in the Requirements tab to enable
            analysis.
          </span>
        </div>
      ) : null}
    </div>
  );
}
