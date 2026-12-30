"use client";

import { Check, Copy, Info, X } from "lucide-react";
import * as React from "react";
import { createPortal } from "react-dom";
import { Button } from "@/components/ui/button";
import {
  copyDemoCodeToClipboard,
  DEMO_CODE_DIALOG_COPY,
  DEMO_REGISTRATION_CODE,
  type DemoCodeCopyStatus,
  getNextFocusTrapIndex,
} from "@/lib/supabase/demo-code-helpers";

const FOCUSABLE_SELECTOR = [
  'button:not([disabled])',
  'a[href]',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(", ");

const COPY_RESET_MS = 2500;

interface DemoCodeDialogProps {
  open: boolean;
  onClose: () => void;
  triggerRef: React.RefObject<HTMLButtonElement | null>;
}

/**
 * Dismissible Electric Porcelain modal displaying the temporary demo
 * registration code on the signup page. Never mounted on `/verify-email`.
 */
export function DemoCodeDialog({
  open,
  onClose,
  triggerRef,
}: DemoCodeDialogProps) {
  const wasOpenRef = React.useRef(false);

  React.useEffect(() => {
    if (open) {
      wasOpenRef.current = true;
      return;
    }

    if (wasOpenRef.current) {
      wasOpenRef.current = false;
      triggerRef.current?.focus();
    }
  }, [open, triggerRef]);

  if (!open || typeof document === "undefined") {
    return null;
  }

  return createPortal(<DemoCodeDialogContent onClose={onClose} />, document.body);
}

function DemoCodeDialogContent({ onClose }: { onClose: () => void }) {
  const panelRef = React.useRef<HTMLDivElement | null>(null);
  const copyButtonRef = React.useRef<HTMLButtonElement | null>(null);
  const resetTimerRef = React.useRef<number | null>(null);
  const [copyStatus, setCopyStatus] =
    React.useState<DemoCodeCopyStatus>("idle");

  const clearResetTimer = React.useCallback(() => {
    if (resetTimerRef.current !== null) {
      window.clearTimeout(resetTimerRef.current);
      resetTimerRef.current = null;
    }
  }, []);

  React.useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const focusFrame = window.requestAnimationFrame(() => {
      copyButtonRef.current?.focus();
    });

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onClose();
        return;
      }

      if (event.key !== "Tab" || !panelRef.current) {
        return;
      }

      const focusables = Array.from(
        panelRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
      );
      if (focusables.length === 0) {
        return;
      }

      const activeElement = document.activeElement as HTMLElement | null;
      const currentIndex = activeElement
        ? focusables.indexOf(activeElement)
        : -1;
      const nextIndex = getNextFocusTrapIndex({
        currentIndex,
        totalItems: focusables.length,
        shiftKey: event.shiftKey,
      });

      if (nextIndex !== null) {
        event.preventDefault();
        focusables[nextIndex]?.focus();
      }
    }

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      window.cancelAnimationFrame(focusFrame);
      document.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = previousOverflow;
      clearResetTimer();
    };
  }, [clearResetTimer, onClose]);

  async function handleCopy() {
    clearResetTimer();
    const ok = await copyDemoCodeToClipboard(DEMO_REGISTRATION_CODE);
    setCopyStatus(ok ? "copied" : "failed");

    if (ok) {
      resetTimerRef.current = window.setTimeout(() => {
        setCopyStatus("idle");
        resetTimerRef.current = null;
      }, COPY_RESET_MS);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="demo-code-dialog-title"
      aria-describedby="demo-code-dialog-description demo-code-dialog-disclaimer"
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink/50 p-4 backdrop-blur-[2px]"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        ref={panelRef}
        className="w-full max-w-md rounded-2xl border border-rule-strong bg-card p-5 text-card-foreground shadow-sheet sm:p-6"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-1.5 rounded-full border border-electric-tint bg-electric-wash px-2.5 py-0.5 text-[11px] font-medium text-electric">
              <Info className="size-3.5" aria-hidden="true" />
              <span>Temporary demo access</span>
            </div>
            <h2
              id="demo-code-dialog-title"
              className="pt-1 text-lg font-semibold tracking-[-0.02em] text-ink"
            >
              {DEMO_CODE_DIALOG_COPY.title}:{" "}
              <span className="font-mono text-electric">
                {DEMO_REGISTRATION_CODE}
              </span>
            </h2>
          </div>

          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={onClose}
            aria-label={DEMO_CODE_DIALOG_COPY.closeAriaLabel}
            className="shrink-0 text-ink-muted hover:bg-muted hover:text-ink"
          >
            <X className="size-4" aria-hidden="true" />
          </Button>
        </div>

        <p
          id="demo-code-dialog-description"
          className="mt-3 text-sm leading-relaxed text-ink-soft"
        >
          {DEMO_CODE_DIALOG_COPY.usage}
        </p>

        <div className="mt-4 flex flex-col gap-3 rounded-xl border border-electric-tint bg-electric-wash px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="font-mono text-[11px] uppercase tracking-[0.06em] text-ink-muted">
              6-digit code
            </p>
            <p
              data-testid="demo-registration-code-value"
              className="mt-0.5 select-all font-mono text-2xl font-semibold tracking-[0.28em] text-ink"
            >
              {DEMO_REGISTRATION_CODE}
            </p>
          </div>

          <Button
            ref={copyButtonRef}
            type="button"
            onClick={handleCopy}
            className="h-10 w-full shrink-0 gap-2 bg-electric px-4 text-sm font-medium text-white hover:bg-electric-hover sm:w-auto"
          >
            {copyStatus === "copied" ? (
              <>
                <Check className="size-4" aria-hidden="true" />
                <span>{DEMO_CODE_DIALOG_COPY.copiedButton}</span>
              </>
            ) : (
              <>
                <Copy className="size-4" aria-hidden="true" />
                <span>{DEMO_CODE_DIALOG_COPY.copyButton}</span>
              </>
            )}
          </Button>
        </div>

        <p
          role="status"
          aria-live="polite"
          className={
            copyStatus === "failed"
              ? "mt-2 text-xs font-medium text-destructive"
              : "mt-2 min-h-4 text-xs font-medium text-success"
          }
        >
          {copyStatus === "copied"
            ? DEMO_CODE_DIALOG_COPY.copiedStatus
            : copyStatus === "failed"
              ? DEMO_CODE_DIALOG_COPY.copyFailedStatus
              : ""}
        </p>

        <p
          id="demo-code-dialog-disclaimer"
          className="mt-3 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs leading-relaxed text-amber-950 dark:text-amber-200"
        >
          {DEMO_CODE_DIALOG_COPY.disclaimer}
        </p>

        <div className="mt-5 flex justify-end">
          <Button
            type="button"
            variant="outline"
            onClick={onClose}
            className="h-9 w-full border-rule-strong bg-background px-4 text-ink hover:bg-muted sm:w-auto"
          >
            {DEMO_CODE_DIALOG_COPY.closeButton}
          </Button>
        </div>
      </div>
    </div>
  );
}
