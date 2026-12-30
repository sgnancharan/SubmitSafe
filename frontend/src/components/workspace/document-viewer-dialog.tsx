"use client";

import {
  ExternalLink,
  Maximize2,
  Minus,
  Plus,
  RefreshCw,
  RotateCcw,
  X,
} from "lucide-react";
import * as React from "react";
import { cn } from "cn";
import { validateDocumentPreviewUrl } from "@/lib/workspace/security-guards";

interface DocumentViewerDialogProps {
  open: boolean;
  title: string;
  filename: string;
  mimeType: string;
  url: string | null;
  loading: boolean;
  error: string | null;
  onClose: () => void;
  onRetry?: () => void;
}

const ZOOM_STEPS = [0.5, 0.75, 1, 1.25, 1.5, 2] as const;

/**
 * Professional, authenticated document preview dialog with image zoom/fit/reset
 * controls, scrollable inspection viewport, supported PDF preview, and honest
 * loading/expired/error retry states.
 *
 * Never exposes private storage paths, tokens, or credentials.
 */
export function DocumentViewerDialog({
  open,
  title,
  filename,
  mimeType,
  url,
  loading,
  error,
  onClose,
  onRetry,
}: DocumentViewerDialogProps) {
  const [zoom, setZoom] = React.useState(1);
  const [fitMode, setFitMode] = React.useState(true);
  const isImage = mimeType.startsWith("image/");
  const isPdf = mimeType === "application/pdf";

  React.useEffect(() => {
    if (!open) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  const [prevKey, setPrevKey] = React.useState(`${open}:${filename}`);
  const currKey = `${open}:${filename}`;
  if (currKey !== prevKey) {
    setPrevKey(currKey);
    if (open) {
      setZoom(1);
      setFitMode(true);
    }
  }

  const validation = url
    ? validateDocumentPreviewUrl(url, {
        trustedOrigin: process.env.NEXT_PUBLIC_SUPABASE_URL ?? null,
        requireTrustedOrigin: false,
      })
    : null;
  const safeUrl = validation && validation.valid ? validation.url : null;
  const effectiveError =
    error ??
    (validation && !validation.valid ? validation.reason : null);

  if (!open) return null;

  function stepZoom(dir: -1 | 1) {
    setFitMode(false);
    setZoom((curr) => {
      const idx = ZOOM_STEPS.findIndex((s) => s >= curr);
      const base = idx === -1 ? ZOOM_STEPS.length - 1 : idx;
      const next = Math.max(0, Math.min(ZOOM_STEPS.length - 1, base + dir));
      return ZOOM_STEPS[next];
    });
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink/55 p-3 backdrop-blur-[2px] sm:p-6"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Document preview: ${title}`}
        className="ss-dialog-in flex max-h-[90dvh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-rule-strong bg-card shadow-[var(--shadow-sheet)]"
      >
        {/* Clean Viewer Header */}
        <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-rule px-4 py-3 sm:px-5">
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-sm font-bold text-ink">{title}</h2>
            <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-ink-subtle">
              <span className="truncate font-mono">{filename}</span>
              <span className="rounded bg-porcelain-recessed px-1.5 py-0.5 font-mono text-[10px] uppercase text-ink-muted">
                {isPdf ? "PDF" : isImage ? mimeType.replace("image/", "").toUpperCase() : mimeType}
              </span>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {isImage && safeUrl && !loading && !effectiveError ? (
              <div
                className="flex items-center gap-0.5 rounded-lg border border-rule bg-porcelain p-0.5"
                role="group"
                aria-label="Image zoom controls"
              >
                <button
                  type="button"
                  onClick={() => stepZoom(-1)}
                  aria-label="Zoom out"
                  className="grid size-7 place-items-center rounded-md text-ink-muted ss-transition hover:bg-card hover:text-ink"
                >
                  <Minus className="size-3.5" aria-hidden="true" />
                </button>
                <span className="min-w-[44px] text-center font-mono text-[11px] font-medium text-ink tabular-nums">
                  {fitMode ? "Fit" : `${Math.round(zoom * 100)}%`}
                </span>
                <button
                  type="button"
                  onClick={() => stepZoom(1)}
                  aria-label="Zoom in"
                  className="grid size-7 place-items-center rounded-md text-ink-muted ss-transition hover:bg-card hover:text-ink"
                >
                  <Plus className="size-3.5" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setFitMode(true);
                    setZoom(1);
                  }}
                  aria-label="Fit to view"
                  title="Fit to view"
                  className="grid size-7 place-items-center rounded-md text-ink-muted ss-transition hover:bg-card hover:text-ink"
                >
                  <Maximize2 className="size-3.5" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setFitMode(false);
                    setZoom(1);
                  }}
                  aria-label="Reset zoom to 100%"
                  title="Reset to 100%"
                  className="grid size-7 place-items-center rounded-md text-ink-muted ss-transition hover:bg-card hover:text-ink"
                >
                  <RotateCcw className="size-3.5" aria-hidden="true" />
                </button>
              </div>
            ) : null}

            {safeUrl && !loading && !effectiveError ? (
              <a
                href={safeUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-rule-strong bg-card px-2.5 text-xs font-semibold text-ink ss-transition hover:border-ink"
              >
                <ExternalLink className="size-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">Open</span>
              </a>
            ) : null}

            <button
              type="button"
              onClick={onClose}
              aria-label="Close document viewer"
              className="grid size-8 place-items-center rounded-lg border border-rule-strong bg-card text-ink-muted ss-transition hover:border-ink hover:text-ink"
            >
              <X className="size-4" aria-hidden="true" />
            </button>
          </div>
        </header>

        {/* Scrollable Document Inspection Area */}
        <div className="min-h-[280px] flex-1 overflow-auto bg-porcelain p-4 sm:p-6">
          {loading ? (
            <div className="flex h-64 flex-col items-center justify-center gap-2 text-xs text-ink-muted">
              <RefreshCw
                className="size-5 animate-spin text-electric motion-reduce:animate-none"
                aria-hidden="true"
              />
              <p>Generating short-lived signed preview URL…</p>
            </div>
          ) : effectiveError ? (
            <div className="mx-auto flex max-w-md flex-col items-center justify-center gap-3 rounded-xl border border-error-border bg-error-bg p-6 text-center text-xs">
              <p className="font-semibold text-error">Preview unavailable or expired</p>
              <p className="text-ink-muted">{effectiveError}</p>
              {onRetry ? (
                <button
                  type="button"
                  onClick={onRetry}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-electric px-3 font-semibold text-white ss-transition hover:bg-electric-hover"
                >
                  <RefreshCw className="size-3.5" aria-hidden="true" />
                  Retry preview
                </button>
              ) : null}
            </div>
          ) : safeUrl && isImage ? (
            <div className={cn("flex min-h-full items-center justify-center", !fitMode && "items-start")}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={safeUrl}
                alt={title}
                style={fitMode ? undefined : { width: `${Math.round(zoom * 100)}%`, maxWidth: "none" }}
                className={cn(
                  "rounded-lg border border-rule bg-card shadow-[var(--shadow-paper)] transition-[width] duration-150",
                  fitMode && "max-h-[65dvh] w-auto max-w-full object-contain",
                )}
              />
            </div>
          ) : safeUrl && isPdf ? (
            <iframe
              src={safeUrl}
              title={`PDF preview for ${title}`}
              className="h-[65dvh] w-full rounded-lg border border-rule bg-card"
            />
          ) : (
            <div className="mx-auto max-w-md rounded-xl border border-rule bg-card p-6 text-center text-xs text-ink-muted">
              Inline preview is not supported for this format. Use Open to view the signed file safely.
            </div>
          )}
        </div>

        {/* Footer note */}
        <footer className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-rule bg-card px-4 py-2 text-[11px] text-ink-subtle sm:px-5">
          <span>Short-lived authenticated preview · Private storage paths hidden</span>
          {onRetry && safeUrl && !loading && !effectiveError ? (
            <button
              type="button"
              onClick={onRetry}
              className="font-medium text-ink-muted hover:text-ink hover:underline"
            >
              Refresh link
            </button>
          ) : null}
        </footer>
      </div>
    </div>
  );
}
