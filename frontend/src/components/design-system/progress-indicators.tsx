import { cn } from "cn";

export function LinearProgress({
  value,
  max = 100,
  label,
  tone = "electric",
  className,
}: {
  value: number;
  max?: number;
  label?: string;
  tone?: "electric" | "ok" | "warn" | "err";
  className?: string;
}) {
  const safeMax = max > 0 ? max : 100;
  const clamped = Math.max(0, Math.min(safeMax, value));
  const pct = Math.round((clamped / safeMax) * 100);

  const fillColor =
    tone === "ok"
      ? "bg-success"
      : tone === "warn"
        ? "bg-warning"
        : tone === "err"
          ? "bg-error"
          : "bg-electric";

  return (
    <div className={cn("w-full space-y-1.5", className)}>
      {label ? (
        <div className="flex items-center justify-between gap-3 text-xs">
          <span className="font-medium text-ink">{label}</span>
          <span className="font-mono text-ink-muted tabular-nums">{pct}%</span>
        </div>
      ) : null}
      <div
        role="progressbar"
        aria-valuenow={clamped}
        aria-valuemin={0}
        aria-valuemax={safeMax}
        aria-label={label ?? "Progress"}
        className="h-1.5 w-full overflow-hidden rounded-full border border-rule bg-porcelain-recessed"
      >
        <div
          className={cn(
            "h-full rounded-full transition-[width] duration-300 ease-[var(--ease-porcelain)]",
            fillColor,
          )}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}

export type SegmentState = "ok" | "warn" | "err" | "pending";

export function SegmentedRuleBar({
  segments,
  ariaLabel = "Rule check breakdown",
  className,
}: {
  segments: readonly SegmentState[];
  ariaLabel?: string;
  className?: string;
}) {
  return (
    <div
      role="img"
      aria-label={ariaLabel}
      className={cn("flex h-2 w-full gap-1", className)}
    >
      {segments.map((state, idx) => (
        <span
          key={idx}
          className={cn(
            "flex-1 rounded-full border transition-colors duration-200",
            state === "ok" && "border-success bg-success",
            state === "warn" && "border-warning bg-warning",
            state === "err" && "border-error bg-error",
            state === "pending" && "border-rule bg-card",
          )}
        />
      ))}
    </div>
  );
}

export interface WorkflowStep {
  number: string;
  title: string;
  description: string;
  state: "complete" | "current" | "upcoming";
}

export function WorkflowStepRail({
  steps,
  className,
}: {
  steps: readonly WorkflowStep[];
  className?: string;
}) {
  return (
    <ol className={cn("grid gap-5 sm:grid-cols-2 lg:grid-cols-4", className)}>
      {steps.map((step, index) => (
        <li
          key={step.number}
          className={cn(
            "flex flex-col gap-2 border-t-2 pt-4",
            step.state === "complete" && "border-success",
            step.state === "current" && "border-electric",
            step.state === "upcoming" && "border-rule-strong",
          )}
        >
          <div className="flex items-center justify-between gap-2">
            <span
              className={cn(
                "font-serif text-3xl italic leading-none",
                step.state === "complete"
                  ? "text-success"
                  : step.state === "current"
                    ? "text-electric"
                    : "text-ink-subtle",
              )}
            >
              {step.number}
            </span>
            {index < steps.length - 1 ? (
              <span
                aria-hidden="true"
                className="hidden text-xs text-ink-subtle lg:inline"
              >
                →
              </span>
            ) : null}
          </div>
          <h3 className="text-base font-bold tracking-tight text-ink">
            {step.title}
          </h3>
          <p className="text-sm leading-relaxed text-ink-muted">
            {step.description}
          </p>
        </li>
      ))}
    </ol>
  );
}
