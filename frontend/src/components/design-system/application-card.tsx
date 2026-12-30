import { ArrowRight } from "lucide-react";
import { cn } from "cn";
import { LinearProgress } from "./progress-indicators";
import { StatusPill, type StatusTone } from "./status-pill";

export function ApplicationSummaryCard({
  title,
  category,
  statusLabel,
  statusTone,
  completedDocs,
  totalDocs,
  openIssues,
  updatedLabel,
  onAction,
  actionLabel = "Open checklist",
  className,
}: {
  title: string;
  category: string;
  statusLabel: string;
  statusTone: StatusTone;
  completedDocs: number;
  totalDocs: number;
  openIssues: number;
  updatedLabel: string;
  onAction?: () => void;
  actionLabel?: string;
  className?: string;
}) {
  const pctTone =
    statusTone === "ok"
      ? "ok"
      : statusTone === "err"
        ? "err"
        : statusTone === "warn"
          ? "warn"
          : "electric";

  return (
    <article
      className={cn(
        "flex flex-col gap-4 rounded-xl border border-rule-strong bg-card p-5 shadow-[var(--shadow-paper)] ss-transition hover:border-electric/60",
        className,
      )}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 space-y-0.5">
          <h3 className="text-base font-bold tracking-tight text-ink">
            {title}
          </h3>
          <p className="text-xs font-medium text-ink-subtle">{category}</p>
        </div>
        <StatusPill tone={statusTone} showDot>
          {statusLabel}
        </StatusPill>
      </div>

      <LinearProgress
        value={completedDocs}
        max={Math.max(1, totalDocs)}
        label={`${completedDocs} of ${totalDocs} documents attached`}
        tone={pctTone}
      />

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-rule pt-3.5 text-xs">
        <div className="flex flex-wrap items-center gap-3 text-ink-muted">
          <span className="font-mono">
            {openIssues === 0
              ? "0 open issues"
              : `${openIssues} open issue${openIssues === 1 ? "" : "s"}`}
          </span>
          <span aria-hidden="true" className="text-rule-strong">
            ·
          </span>
          <span>{updatedLabel}</span>
        </div>

        <button
          type="button"
          onClick={onAction}
          className="inline-flex items-center gap-1.5 font-semibold text-electric ss-transition hover:text-electric-hover"
        >
          <span>{actionLabel}</span>
          <ArrowRight className="size-3.5" aria-hidden="true" />
        </button>
      </div>
    </article>
  );
}
