import { AlertCircle, FolderOpen, RefreshCw } from "lucide-react";
import { cn } from "cn";

export function CardSkeleton({ className }: { className?: string }) {
  return (
    <div
      role="status"
      aria-label="Loading card"
      className={cn(
        "space-y-4 rounded-xl border border-rule bg-card p-5",
        className,
      )}
    >
      <div className="flex items-center justify-between gap-3">
        <div className="ss-skeleton h-4 w-40 rounded-[4px]" />
        <div className="ss-skeleton h-5 w-16 rounded-[4px]" />
      </div>
      <div className="space-y-2">
        <div className="ss-skeleton h-3 w-full rounded-[4px]" />
        <div className="ss-skeleton h-3 w-3/4 rounded-[4px]" />
      </div>
      <div className="ss-skeleton h-1.5 w-full rounded-full" />
      <span className="sr-only">Loading content...</span>
    </div>
  );
}

export function ChecklistRowSkeleton({ className }: { className?: string }) {
  return (
    <div
      role="status"
      aria-label="Loading checklist row"
      className={cn(
        "flex flex-wrap items-center justify-between gap-4 rounded-lg border border-rule bg-card px-4 py-3.5",
        className,
      )}
    >
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <div className="ss-skeleton size-8 shrink-0 rounded-lg" />
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="ss-skeleton h-3.5 w-36 max-w-full rounded-[4px]" />
          <div className="ss-skeleton h-2.5 w-48 max-w-full rounded-[4px]" />
        </div>
      </div>
      <div className="flex items-center gap-2">
        <div className="ss-skeleton h-5 w-20 rounded-[4px]" />
        <div className="ss-skeleton h-8 w-20 rounded-lg" />
      </div>
      <span className="sr-only">Loading checklist row...</span>
    </div>
  );
}

export function EmptyStatePanel({
  title,
  description,
  action,
  className,
}: {
  title: string;
  description: string;
  action?: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-rule-strong bg-card px-6 py-10 text-center",
        className,
      )}
    >
      <span className="grid size-10 place-items-center rounded-lg border border-rule bg-porcelain text-ink-muted">
        <FolderOpen className="size-4" aria-hidden="true" />
      </span>
      <div className="max-w-md space-y-1">
        <h3 className="text-base font-semibold text-ink">{title}</h3>
        <p className="text-sm leading-relaxed text-ink-muted">{description}</p>
      </div>
      {action ? <div className="pt-1">{action}</div> : null}
    </div>
  );
}

export function ErrorStateBanner({
  title,
  message,
  code,
  onRetry,
  className,
}: {
  title: string;
  message: string;
  code?: string;
  onRetry?: () => void;
  className?: string;
}) {
  return (
    <div
      role="alert"
      className={cn(
        "flex flex-col gap-3 rounded-xl border border-error-border bg-error-bg px-4 py-4 sm:flex-row sm:items-start sm:justify-between",
        className,
      )}
    >
      <div className="flex items-start gap-3">
        <AlertCircle
          className="mt-0.5 size-4 shrink-0 text-error"
          aria-hidden="true"
        />
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-sm font-semibold text-error">{title}</p>
            {code ? (
              <span className="rounded-[4px] border border-error-border bg-card px-1.5 py-0.5 font-mono text-[10px] text-error">
                {code}
              </span>
            ) : null}
          </div>
          <p className="text-sm leading-relaxed text-ink">{message}</p>
        </div>
      </div>
      {onRetry ? (
        <button
          type="button"
          onClick={onRetry}
          className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg border border-error-border bg-card px-3 py-1.5 text-xs font-semibold text-error ss-transition hover:bg-porcelain"
        >
          <RefreshCw className="size-3.5" aria-hidden="true" />
          Retry
        </button>
      ) : null}
    </div>
  );
}
