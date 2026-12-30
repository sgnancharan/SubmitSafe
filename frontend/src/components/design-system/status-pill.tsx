import { cn } from "cn";

export type ChecklistItemStatus =
  | "not_uploaded"
  | "uploaded"
  | "processing"
  | "possible_match"
  | "needs_review"
  | "user_confirmed"
  | "needs_correction"
  | "ready"
  | "unable_to_verify";

export type StatusTone = "ok" | "warn" | "err" | "info" | "neutral" | "simulated";

const TONE_STYLES: Record<StatusTone, string> = {
  ok: "bg-success-bg text-success border-success-border",
  warn: "bg-warning-bg text-warning border-warning-border",
  err: "bg-error-bg text-error border-error-border",
  info: "bg-info-bg text-info border-info-border",
  neutral: "bg-porcelain-recessed text-ink-muted border-rule",
  simulated: "bg-card text-ink-muted border-rule-strong border-dashed",
};

const DOT_STYLES: Record<StatusTone, string> = {
  ok: "bg-success",
  warn: "bg-warning",
  err: "bg-error",
  info: "bg-info",
  neutral: "bg-ink-subtle",
  simulated: "bg-electric",
};

export function StatusPill({
  tone = "neutral",
  showDot = false,
  className,
  children,
}: {
  tone?: StatusTone;
  showDot?: boolean;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <span
      className={cn(
        "inline-flex w-fit shrink-0 items-center gap-1.5 rounded-[4px] border px-2 py-[3px] font-mono text-[11px] font-medium leading-[1.25] tracking-[0.04em] uppercase whitespace-nowrap",
        TONE_STYLES[tone],
        className,
      )}
    >
      {showDot ? (
        <span
          aria-hidden="true"
          className={cn("size-1.5 shrink-0 rounded-full", DOT_STYLES[tone])}
        />
      ) : null}
      <span>{children}</span>
    </span>
  );
}

export const CHECKLIST_STATUS_META: Record<
  ChecklistItemStatus,
  { label: string; tone: StatusTone; description: string }
> = {
  not_uploaded: {
    label: "Not uploaded",
    tone: "neutral",
    description: "No file is attached to this checklist slot yet.",
  },
  uploaded: {
    label: "Uploaded",
    tone: "info",
    description: "File saved privately; awaiting classification and extraction.",
  },
  processing: {
    label: "Processing",
    tone: "info",
    description: "Document inspection is currently running.",
  },
  possible_match: {
    label: "Possible match",
    tone: "warn",
    description:
      "Uploaded document may satisfy this requirement — review and confirm before treating it as matched.",
  },
  needs_review: {
    label: "Needs review",
    tone: "warn",
    description:
      "Automated checks could not confirm exact requirement fit; manual review is needed.",
  },
  user_confirmed: {
    label: "User confirmed",
    tone: "info",
    description:
      "Confirmed by you (separate from automated checks and not official legal authentication).",
  },
  needs_correction: {
    label: "Needs correction",
    tone: "err",
    description: "One or more validation findings require action before submitting.",
  },
  ready: {
    label: "Ready",
    tone: "ok",
    description: "Passed configured checks on the latest non-stale run.",
  },
  unable_to_verify: {
    label: "Unable to verify",
    tone: "warn",
    description: "Scan is unreadable or extraction could not complete.",
  },
};

export function ChecklistStatusPill({
  status,
  className,
}: {
  status: ChecklistItemStatus;
  className?: string;
}) {
  const meta = CHECKLIST_STATUS_META[status];
  return (
    <StatusPill tone={meta.tone} showDot className={className}>
      {meta.label}
    </StatusPill>
  );
}

export function RequirementConfirmationPill({
  status,
}: {
  status: "confirmed" | "proposed" | "rejected";
}) {
  if (status === "confirmed") {
    return <StatusPill tone="ok">Confirmed</StatusPill>;
  }
  if (status === "proposed") {
    return <StatusPill tone="warn">Unconfirmed draft</StatusPill>;
  }
  return <StatusPill tone="neutral">Excluded</StatusPill>;
}
