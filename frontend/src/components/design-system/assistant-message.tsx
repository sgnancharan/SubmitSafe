import { AlertCircle, RefreshCw, Sparkles } from "lucide-react";
import { cn } from "cn";
import { StatusPill } from "./status-pill";

export interface AssistantCitation {
  label: string;
  verified: boolean;
}

export function AssistantUserMessage({ text }: { text: string }) {
  return (
    <div className="flex justify-end">
      <div className="max-w-[88%] rounded-xl rounded-br-sm bg-ink px-4 py-2.5 text-sm leading-relaxed text-porcelain">
        {text}
      </div>
    </div>
  );
}

export function AssistantReplyMessage({
  text,
  citations,
  note,
  isSimulated = false,
}: {
  text: string;
  citations?: readonly AssistantCitation[];
  note?: string;
  isSimulated?: boolean;
}) {
  return (
    <div className="flex items-start gap-2.5">
      <span
        aria-hidden="true"
        className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-lg border border-electric-tint bg-electric-wash text-electric"
      >
        <Sparkles className="size-3.5" />
      </span>
      <div className="min-w-0 max-w-[90%] space-y-2.5 rounded-xl rounded-tl-sm border border-rule-strong bg-card px-4 py-3 text-sm leading-relaxed text-ink shadow-[var(--shadow-paper)]">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold text-ink">
            SUBMITSAFE Assistant
          </span>
          {isSimulated ? (
            <StatusPill tone="simulated">Simulated preview</StatusPill>
          ) : null}
        </div>
        <p className="text-ink-muted">{text}</p>
        {citations && citations.length > 0 ? (
          <div className="flex flex-wrap gap-1.5 pt-0.5">
            {citations.map((cit) => (
              <StatusPill
                key={cit.label}
                tone={cit.verified ? "ok" : "warn"}
                className="max-w-full normal-case tracking-normal whitespace-normal break-words"
              >
                {cit.verified ? cit.label : `${cit.label} (unverified)`}
              </StatusPill>
            ))}
          </div>
        ) : null}
        {note ? (
          <p className="border-t border-rule pt-2 font-mono text-[11px] text-ink-subtle">
            {note}
          </p>
        ) : null}
      </div>
    </div>
  );
}

export function AssistantPromptChips({
  prompts,
  onSelect,
  className,
}: {
  prompts: readonly string[];
  onSelect?: (prompt: string) => void;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-wrap gap-2", className)}>
      {prompts.map((prompt) => (
        <button
          key={prompt}
          type="button"
          onClick={() => onSelect?.(prompt)}
          className="rounded-full border border-rule-strong bg-card px-3 py-1.5 text-left text-xs font-medium text-ink ss-transition hover:border-electric hover:bg-electric-wash hover:text-electric"
        >
          {prompt}
        </button>
      ))}
    </div>
  );
}

export function AssistantStatusNotice({
  state,
  onRetry,
}: {
  state: "loading" | "error" | "backend_unavailable";
  onRetry?: () => void;
}) {
  if (state === "loading") {
    return (
      <div
        role="status"
        className="flex items-center gap-3 rounded-xl border border-rule bg-card px-4 py-3 text-xs text-ink-muted"
      >
        <div className="ss-skeleton size-6 rounded-md" />
        <div className="flex-1 space-y-1.5">
          <div className="ss-skeleton h-2.5 w-40 rounded" />
          <div className="ss-skeleton h-2.5 w-24 rounded" />
        </div>
        <span className="sr-only">Generating response...</span>
      </div>
    );
  }

  if (state === "backend_unavailable") {
    return (
      <div className="space-y-1.5 rounded-xl border border-dashed border-rule-strong bg-porcelain px-4 py-3 text-xs text-ink-muted">
        <div className="flex flex-wrap items-center gap-2">
          <StatusPill tone="neutral">Endpoint pending</StatusPill>
          <span className="font-semibold text-ink">
            AI Assistant API not connected yet
          </span>
        </div>
        <p className="leading-relaxed">
          No backend assistant Edge Function exists in the shared repository yet.
          Live questions will connect once the backend contract is deployed.
        </p>
      </div>
    );
  }

  return (
    <div
      role="alert"
      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-error-border bg-error-bg px-4 py-3 text-xs text-error"
    >
      <span className="inline-flex items-center gap-2 font-medium">
        <AlertCircle className="size-4 shrink-0" aria-hidden="true" />
        Unable to reach assistant service right now.
      </span>
      {onRetry ? (
        <button
          type="button"
          onClick={onRetry}
          className="inline-flex items-center gap-1.5 rounded-md border border-error-border bg-card px-2.5 py-1 font-semibold text-error ss-transition hover:bg-porcelain"
        >
          <RefreshCw className="size-3" aria-hidden="true" />
          Retry
        </button>
      ) : null}
    </div>
  );
}
