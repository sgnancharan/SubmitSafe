"use client";

import {
  AlertTriangle,
  CheckCircle2,
  Info,
  X,
  XCircle,
} from "lucide-react";
import * as React from "react";
import { cn } from "cn";
import type {
  FeedbackTone,
  OperationFeedbackItem,
} from "@/lib/workspace/operation-feedback";

const TONE_STYLES: Record<
  FeedbackTone,
  { wrap: string; icon: typeof Info; iconCls: string; role: "status" | "alert" }
> = {
  ok: {
    wrap: "border-success-border bg-card text-ink",
    icon: CheckCircle2,
    iconCls: "text-success",
    role: "status",
  },
  info: {
    wrap: "border-info-border bg-card text-ink",
    icon: Info,
    iconCls: "text-electric",
    role: "status",
  },
  warn: {
    wrap: "border-warning-border bg-card text-ink",
    icon: AlertTriangle,
    iconCls: "text-warning",
    role: "alert",
  },
  err: {
    wrap: "border-error-border bg-card text-ink",
    icon: XCircle,
    iconCls: "text-error",
    role: "alert",
  },
};

/**
 * Lightweight, accessible, zero-dependency operation feedback stack.
 *
 * Positioned at top-right (offset below mobile header) so it never covers the
 * sidebar navigation, AI Assistant composer, or mobile action buttons.
 */
export function OperationToastHost({
  items,
  onDismiss,
}: {
  items: readonly OperationFeedbackItem[];
  onDismiss: (id: string) => void;
}) {
  if (items.length === 0) return null;

  return (
    <div
      aria-live="polite"
      aria-relevant="additions text"
      className="pointer-events-none fixed right-4 top-16 z-[70] flex w-[min(360px,calc(100vw-2rem))] flex-col gap-2 lg:top-4"
    >
      {items.map((item) => {
        const meta = TONE_STYLES[item.tone];
        const Icon = meta.icon;
        return (
          <div
            key={item.id}
            role={meta.role}
            className={cn(
              "ss-dialog-in pointer-events-auto flex items-start gap-2.5 rounded-xl border px-3.5 py-3 shadow-[var(--shadow-sheet)]",
              meta.wrap,
            )}
          >
            <Icon
              className={cn("mt-0.5 size-4 shrink-0", meta.iconCls)}
              aria-hidden="true"
            />
            <div className="min-w-0 flex-1 space-y-0.5 text-xs">
              <p className="font-semibold text-ink">{item.title}</p>
              <p className="leading-relaxed text-ink-muted">{item.message}</p>
            </div>
            <button
              type="button"
              onClick={() => onDismiss(item.id)}
              aria-label={`Dismiss notification: ${item.title}`}
              className="grid size-6 shrink-0 place-items-center rounded-md text-ink-subtle ss-transition hover:bg-porcelain-recessed hover:text-ink"
            >
              <X className="size-3.5" aria-hidden="true" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
