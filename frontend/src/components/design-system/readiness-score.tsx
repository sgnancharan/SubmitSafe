import { cn } from "cn";
import { StatusPill } from "./status-pill";

export interface ReadinessComponentItem {
  key: string;
  label: string;
  score: number;
  maxScore: number;
  details: string;
}

export function ReadinessScorePanel({
  total,
  max = 100,
  readinessLabel,
  readinessTone = "warn",
  components,
  isSimulated = false,
  className,
}: {
  total: number;
  max?: number;
  readinessLabel: string;
  readinessTone?: "ok" | "warn" | "err" | "info";
  components: readonly ReadinessComponentItem[];
  isSimulated?: boolean;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "overflow-hidden rounded-xl border border-rule-strong bg-card shadow-[var(--shadow-paper)]",
        className,
      )}
    >
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-rule bg-porcelain-subtle px-5 py-4">
        <div className="space-y-1">
          <span className="font-mono text-[11px] uppercase tracking-[0.06em] text-ink-subtle">
            Checklist readiness score
          </span>
          <div className="flex flex-wrap items-baseline gap-2.5">
            <span
              key={total}
              className="ss-score-settle text-3xl font-bold tracking-tight text-ink tabular-nums"
            >
              {total}
              <span className="text-lg font-medium text-ink-subtle">/{max}</span>
            </span>
            <StatusPill tone={readinessTone} showDot>
              {readinessLabel}
            </StatusPill>
          </div>
        </div>
        {isSimulated ? (
          <StatusPill tone="simulated">Synthetic preview</StatusPill>
        ) : null}
      </div>

      <div className="space-y-4 px-5 py-5">
        {components.map((comp) => {
          const pct =
            comp.maxScore > 0
              ? Math.max(0, Math.min(100, Math.round((comp.score / comp.maxScore) * 100)))
              : 0;
          const barColor =
            pct === 100
              ? "bg-success"
              : pct >= 60
                ? "bg-electric"
                : pct > 0
                  ? "bg-warning"
                  : "bg-error";

          return (
            <div key={comp.key} className="space-y-1.5">
              <div className="flex items-center justify-between gap-3 text-xs">
                <span className="font-semibold text-ink">{comp.label}</span>
                <span className="font-mono font-medium text-ink-muted tabular-nums">
                  {comp.score}/{comp.maxScore}
                </span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full border border-rule bg-porcelain-recessed">
                <div
                  className={cn(
                    "h-full rounded-full transition-[width] duration-300 ease-[var(--ease-porcelain)]",
                    barColor,
                  )}
                  style={{ width: `${pct}%` }}
                />
              </div>
              <p className="text-xs leading-relaxed text-ink-muted">
                {comp.details}
              </p>
            </div>
          );
        })}
      </div>

      <div className="border-t border-rule bg-porcelain-subtle px-5 py-3 text-xs text-ink-subtle">
        Reflects deterministic checklist rules only —{" "}
        <span className="font-medium text-ink">not</span> a prediction or
        probability of application approval.
      </div>
    </div>
  );
}
