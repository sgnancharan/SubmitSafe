import { cn } from "cn";
import { StatusPill } from "./status-pill";

export interface DiffFieldRow {
  label: string;
  value: string;
  state: "neutral" | "warn" | "err" | "ok";
}

export function DocumentDiffComparison({
  leftTitle,
  leftMeta,
  leftFields,
  rightTitle,
  rightMeta,
  rightFields,
  summary,
  safeAction,
  statusTone = "warn",
  statusLabel = "Mismatch detected",
  className,
}: {
  leftTitle: string;
  leftMeta: string;
  leftFields: readonly DiffFieldRow[];
  rightTitle: string;
  rightMeta: string;
  rightFields: readonly DiffFieldRow[];
  summary: string;
  safeAction: string;
  statusTone?: "ok" | "warn" | "err";
  statusLabel?: string;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "space-y-4 rounded-xl border border-rule-strong bg-porcelain-recessed p-4 sm:p-5",
        className,
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <StatusPill tone={statusTone} showDot>
            {statusLabel}
          </StatusPill>
          <span className="text-xs font-medium text-ink">{summary}</span>
        </div>
        <StatusPill tone="simulated">Synthetic comparison</StatusPill>
      </div>

      <div className="grid gap-3 md:grid-cols-2">
        {[
          { title: leftTitle, meta: leftMeta, fields: leftFields },
          { title: rightTitle, meta: rightMeta, fields: rightFields },
        ].map((doc) => (
          <div
            key={doc.title}
            className="flex flex-col gap-3 rounded-lg border border-rule-strong bg-card p-4 shadow-[var(--shadow-paper)]"
          >
            <div className="border-b border-rule pb-2.5">
              <div className="text-sm font-bold text-ink">{doc.title}</div>
              <div className="font-mono text-[11px] text-ink-subtle">
                {doc.meta}
              </div>
            </div>
            <div className="space-y-2">
              {doc.fields.map((field) => (
                <div
                  key={field.label}
                  className={cn(
                    "rounded-md border px-3 py-2",
                    field.state === "warn" && "border-warning-border bg-warning-bg",
                    field.state === "err" && "border-error-border bg-error-bg",
                    field.state === "ok" && "border-success-border bg-success-bg",
                    field.state === "neutral" && "border-rule bg-porcelain-subtle",
                  )}
                >
                  <div className="font-mono text-[10px] uppercase tracking-[0.05em] text-ink-subtle">
                    {field.label}
                  </div>
                  <div className="text-sm font-semibold text-ink">
                    {field.value}
                  </div>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>

      <div className="rounded-lg border border-electric-tint bg-electric-wash px-3.5 py-2.5 text-xs leading-relaxed text-ink">
        <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.05em] text-electric">
          Safe action:{" "}
        </span>
        {safeAction}
      </div>
    </div>
  );
}
