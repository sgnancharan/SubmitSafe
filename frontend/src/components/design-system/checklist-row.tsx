"use client";

import { ChevronDown, ExternalLink, FileText, RefreshCw, Upload } from "lucide-react";
import * as React from "react";
import { cn } from "cn";
import {
  type ChecklistItemStatus,
  ChecklistStatusPill,
  RequirementConfirmationPill,
  StatusPill,
} from "./status-pill";

export interface ChecklistRowItem {
  id: string;
  title: string;
  category: string;
  requirementLevel: "required" | "optional" | "conditional";
  confirmationStatus: "confirmed" | "proposed" | "rejected";
  status: ChecklistItemStatus;
  filename?: string;
  fileSpec?: string;
  whyRequired: string;
  howToObtain: string;
  issuingAuthority?: string;
  sourceLabel?: string | null;
  sourceVerified: boolean;
  validityNote?: string;
  defaultExpanded?: boolean;
}

export function DocumentChecklistRow({
  item,
  onUpload,
  onPreview,
}: {
  item: ChecklistRowItem;
  onUpload?: (id: string) => void;
  onPreview?: (id: string) => void;
}) {
  const [expanded, setExpanded] = React.useState(Boolean(item.defaultExpanded));
  const detailId = React.useId();

  return (
    <div
      className={cn(
        "overflow-hidden rounded-lg border bg-card ss-transition",
        item.status === "needs_correction"
          ? "border-error-border"
          : item.status === "unable_to_verify"
            ? "border-warning-border"
            : expanded
              ? "border-rule-strong"
              : "border-rule hover:border-rule-strong",
      )}
    >
      <div className="flex flex-col gap-3 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <span
            aria-hidden="true"
            className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg border border-rule bg-porcelain text-ink-muted"
          >
            <FileText className="size-4" />
          </span>

          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-semibold text-ink">
                {item.title}
              </span>
              <span className="rounded-[4px] border border-rule bg-porcelain px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-[0.04em] text-ink-muted">
                {item.requirementLevel}
              </span>
              <RequirementConfirmationPill status={item.confirmationStatus} />
            </div>

            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-muted">
              <span>{item.category}</span>
              {item.filename ? (
                <span className="font-mono text-[11px] text-ink">
                  {item.filename}
                </span>
              ) : (
                <span className="font-mono text-[11px] text-ink-subtle">
                  No file attached
                </span>
              )}
              {item.fileSpec ? (
                <span className="font-mono text-[11px] text-ink-subtle">
                  {item.fileSpec}
                </span>
              ) : null}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 sm:justify-end">
          <ChecklistStatusPill status={item.status} />

          {item.status === "not_uploaded" ? (
            <button
              type="button"
              onClick={() => onUpload?.(item.id)}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-electric px-3 text-xs font-semibold text-white ss-transition hover:bg-electric-hover"
            >
              <Upload className="size-3.5" aria-hidden="true" />
              Upload
            </button>
          ) : (
            <div className="flex items-center gap-1.5">
              {item.filename && onPreview ? (
                <button
                  type="button"
                  onClick={() => onPreview(item.id)}
                  className="inline-flex h-8 items-center rounded-lg border border-rule-strong bg-card px-2.5 text-xs font-semibold text-ink ss-transition hover:bg-porcelain-recessed"
                >
                  Preview
                </button>
              ) : null}
              {item.status === "needs_correction" ||
              item.status === "unable_to_verify" ? (
                <button
                  type="button"
                  onClick={() => onUpload?.(item.id)}
                  className="inline-flex h-8 items-center gap-1 rounded-lg bg-electric px-2.5 text-xs font-semibold text-white ss-transition hover:bg-electric-hover"
                >
                  <RefreshCw className="size-3" aria-hidden="true" />
                  Replace
                </button>
              ) : null}
            </div>
          )}

          <button
            type="button"
            aria-expanded={expanded}
            aria-controls={detailId}
            aria-label={expanded ? `Hide guidance for ${item.title}` : `Show guidance for ${item.title}`}
            onClick={() => setExpanded((prev) => !prev)}
            className="grid size-8 place-items-center rounded-lg border border-rule text-ink-muted ss-transition hover:border-ink hover:text-ink"
          >
            <ChevronDown
              className={cn(
                "size-4 transition-transform duration-200",
                expanded && "rotate-180",
              )}
              aria-hidden="true"
            />
          </button>
        </div>
      </div>

      {expanded ? (
        <div
          id={detailId}
          className="grid gap-4 border-t border-rule bg-porcelain-subtle px-4 py-4 text-xs sm:grid-cols-2 lg:grid-cols-3"
        >
          <div className="space-y-1">
            <span className="font-mono text-[10px] uppercase tracking-[0.06em] text-ink-subtle">
              Why it is required
            </span>
            <p className="leading-relaxed text-ink">{item.whyRequired}</p>
          </div>
          <div className="space-y-1">
            <span className="font-mono text-[10px] uppercase tracking-[0.06em] text-ink-subtle">
              How to obtain
            </span>
            <p className="leading-relaxed text-ink">{item.howToObtain}</p>
            {item.issuingAuthority ? (
              <p className="text-ink-muted">
                Issuer: <span className="text-ink">{item.issuingAuthority}</span>
              </p>
            ) : null}
          </div>
          <div className="space-y-1.5">
            <span className="font-mono text-[10px] uppercase tracking-[0.06em] text-ink-subtle">
              Official source &amp; validity
            </span>
            <div>
              {item.sourceVerified && item.sourceLabel ? (
                <StatusPill tone="ok" className="gap-1 normal-case tracking-normal">
                  <ExternalLink className="size-3" aria-hidden="true" />
                  {item.sourceLabel}
                </StatusPill>
              ) : (
                <StatusPill tone="warn">Source not yet verified</StatusPill>
              )}
            </div>
            {item.validityNote ? (
              <p className="font-mono text-[11px] text-ink-muted">
                {item.validityNote}
              </p>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
