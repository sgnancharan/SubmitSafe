"use client";

import {
  AlertTriangle,
  ArrowRight,
  Eye,
  Loader2,
  MessageSquareText,
  RefreshCw,
  Search,
  ShieldCheck,
  Upload,
} from "lucide-react";
import * as React from "react";
import { cn } from "cn";
import {
  EmptyStatePanel,
  ErrorStateBanner,
  StatusPill,
} from "@/components/design-system";
import { DocumentViewerDialog } from "@/components/workspace/document-viewer-dialog";
import { buildFindingAssistantQuestion } from "@/lib/workspace/contextual-assistant";
import { getBrowserEdgeClient } from "@/lib/api/browser-edge-client";
import type {
  UserReviewStatus,
  VerificationFindingDto,
} from "@/lib/api/edge-client";
import { createClient } from "@/lib/supabase/client";
import { validateDocumentFileForUpload } from "@/lib/workspace/document-helpers";
import {
  canManuallyResolveFinding,
  FINDING_CATEGORY_LABELS,
  groupFindingsBySeverity,
  SEVERITY_ORDER,
} from "@/lib/workspace/findings-helpers";
import { runAnalysisWithContinuation } from "@/lib/workspace/analysis-continuation";
import {
  filterAndSortFindings,
  formatRevalidationError,
  resolveCrossDocumentEvidence,
  REVIEW_STATUS_META,
  SEVERITY_META,
  WHY_IT_MATTERS,
} from "@/lib/workspace/readiness-helpers";
import type {
  VerificationRunSummary,
  WorkspaceDocumentSummary,
} from "@/lib/workspace/server-queries";
import {
  canPreviewDocument,
  isDocumentDeleting,
  validateDocumentPreviewUrl,
} from "@/lib/workspace/security-guards";
import { uploadDocumentDirectToStorage } from "@/lib/workspace/storage-upload";

interface SmartFixCenterProps {
  applicationId: string;
  findings: VerificationFindingDto[];
  documents?: WorkspaceDocumentSummary[];
  activeRun?: VerificationRunSummary | null;
  hasConfirmedRequirements: boolean;
  onRefresh: () => void;
  onNavigateTab?: (tab: "checklist" | "analysis") => void;
  onAskAi?: (question: string) => void;
}

export function SmartFixCenter({
  applicationId,
  findings,
  documents = [],
  activeRun = null,
  hasConfirmedRequirements,
  onRefresh,
  onNavigateTab,
  onAskAi,
}: SmartFixCenterProps) {
  const replaceInputRef = React.useRef<HTMLInputElement>(null);
  const inFlightRef = React.useRef(false);

  const [targetDocId, setTargetDocId] = React.useState<string | null>(null);
  const [targetDocLabel, setTargetDocLabel] = React.useState<string>("document");
  const [busyFindingId, setBusyFindingId] = React.useState<string | null>(null);
  const [replacingDocId, setReplacingDocId] = React.useState<string | null>(
    null,
  );
  const [revalidating, setRevalidating] = React.useState(false);
  const [progressNote, setProgressNote] = React.useState<string | null>(null);
  const [pendingRevalidation, setPendingRevalidation] = React.useState(false);
  const [query, setQuery] = React.useState("");
  const [statusFilter, setStatusFilter] = React.useState<
    "all" | "open" | UserReviewStatus
  >("all");
  const [banner, setBanner] = React.useState<{
    tone: "ok" | "err" | "info";
    title: string;
    message: string;
    retryable?: boolean;
  } | null>(null);
  const [previewState, setPreviewState] = React.useState<{
    title: string;
    filename: string;
    url: string | null;
    mimeType: string;
    loading: boolean;
    error: string | null;
  } | null>(null);

  const filtered = React.useMemo(
    () =>
      filterAndSortFindings(findings, {
        query,
        severityFilter: "all",
        statusFilter,
      }),
    [findings, query, statusFilter],
  );
  const grouped = groupFindingsBySeverity(filtered);
  const isStale = Boolean(activeRun?.is_stale) || pendingRevalidation;

  async function handleReviewStatus(
    finding: VerificationFindingDto,
    nextStatus: UserReviewStatus,
    confirmManualResolution = false,
  ) {
    if (inFlightRef.current) {
      return;
    }
    inFlightRef.current = true;
    setBanner(null);
    setBusyFindingId(finding.id);

    try {
      const client = getBrowserEdgeClient();
      await client.reviewFinding({
        findingId: finding.id,
        userReviewStatus: nextStatus,
        ...(confirmManualResolution ? { confirmManualResolution: true } : {}),
      });
      setBanner({
        tone: "ok",
        title: "Status updated",
        message: `Updated finding review status to "${nextStatus}".`,
      });
      onRefresh();
    } catch (err) {
      const mapped = formatRevalidationError(err);
      setBanner({
        tone: "err",
        title: mapped.title,
        message: mapped.message,
        retryable: mapped.retryable,
      });
    } finally {
      inFlightRef.current = false;
      setBusyFindingId(null);
    }
  }

  async function handleRevalidate() {
    if (inFlightRef.current || revalidating) {
      return;
    }
    inFlightRef.current = true;
    setBanner(null);
    setProgressNote(null);
    setRevalidating(true);

    try {
      const client = getBrowserEdgeClient();
      const outcome = await runAnalysisWithContinuation({
        client,
        mode: "revalidate",
        applicationId,
        invalidationReason: pendingRevalidation ? "document_replaced" : "manual",
        onProgress: (p) => {
          setProgressNote(
            `Processed ${p.completedDocuments} of ${p.totalDocuments} documents — continuing…`,
          );
        },
      });

      if (!outcome.completed) {
        onRefresh();
        setBanner({
          tone: "info",
          title: "Revalidation paused with partial progress",
          message:
            `${outcome.continuation.remainingDocumentCount} document(s) still need extraction before the updated report can finalize. Click Revalidate to continue.`,
          retryable: true,
        });
        return;
      }

      setPendingRevalidation(false);
      setBanner({
        tone: "ok",
        title: "Revalidation complete",
        message:
          "Updated scores and verification findings have been recorded from the backend.",
      });
      onRefresh();
    } catch (err) {
      // Never auto-retry state-changing revalidation requests.
      const mapped = formatRevalidationError(err);
      setBanner({
        tone: "err",
        title: mapped.title,
        message: mapped.message,
        retryable: mapped.retryable,
      });
    } finally {
      inFlightRef.current = false;
      setProgressNote(null);
      setRevalidating(false);
    }
  }

  async function handleReplaceFile(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    const oldDocId = targetDocId;
    if (!file || !oldDocId) {
      return;
    }

    setBanner(null);
    const validation = validateDocumentFileForUpload({
      name: file.name,
      type: file.type,
      size: file.size,
    });
    if (!validation.valid) {
      setBanner({
        tone: "err",
        title: "Replacement file rejected",
        message: validation.error ?? "Unsupported file format or size.",
      });
      event.target.value = "";
      return;
    }

    if (inFlightRef.current) {
      event.target.value = "";
      return;
    }
    inFlightRef.current = true;
    setReplacingDocId(oldDocId);

    try {
      // Existing valid document is never discarded unless upload + replace both succeed.
      const uploadedNew = await uploadDocumentDirectToStorage({
        applicationId,
        file,
      });
      const client = getBrowserEdgeClient();
      await client.replaceDocument({
        oldDocumentId: oldDocId,
        newDocumentId: uploadedNew.id,
      });
      setPendingRevalidation(true);
      setBanner({
        tone: "info",
        title: "Document replaced — revalidation required",
        message: `Replaced ${targetDocLabel} with "${file.name}". Findings stay open until you run Revalidate application and the backend confirms the fix.`,
      });
      onRefresh();
    } catch (err) {
      const mapped = formatRevalidationError(err);
      setBanner({
        tone: "err",
        title: mapped.title,
        message: `${mapped.message} Your previous document was preserved.`,
        retryable: mapped.retryable,
      });
    } finally {
      inFlightRef.current = false;
      setReplacingDocId(null);
      setTargetDocId(null);
      event.target.value = "";
    }
  }

  async function handlePreviewDoc(doc: WorkspaceDocumentSummary) {
    const access = canPreviewDocument(doc);
    if (!access.allowed) {
      setPreviewState({
        title: doc.original_filename,
        filename: doc.document_type.replace(/_/g, " "),
        url: null,
        mimeType: doc.mime_type,
        loading: false,
        error: access.reason,
      });
      return;
    }
    setPreviewState({
      title: doc.original_filename,
      filename: doc.document_type.replace(/_/g, " "),
      url: null,
      mimeType: doc.mime_type,
      loading: true,
      error: null,
    });

    try {
      const supabase = createClient();
      const { data, error } = await supabase.storage
        .from("application-documents")
        .createSignedUrl(doc.storage_path, 60);

      if (error || !data?.signedUrl) {
        setPreviewState((prev) =>
          prev
            ? {
                ...prev,
                loading: false,
                error:
                  "Unable to generate a short-lived signed preview URL for this private file.",
              }
            : null,
        );
        return;
      }

      const checked = validateDocumentPreviewUrl(data.signedUrl, {
        trustedOrigin: process.env.NEXT_PUBLIC_SUPABASE_URL ?? null,
        requireTrustedOrigin: Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL),
      });

      if (!checked.valid) {
        setPreviewState((prev) =>
          prev ? { ...prev, loading: false, error: checked.reason } : null,
        );
        return;
      }

      setPreviewState((prev) =>
        prev ? { ...prev, loading: false, url: checked.url } : null,
      );
    } catch {
      setPreviewState((prev) =>
        prev
          ? {
              ...prev,
              loading: false,
              error: "Unable to load preview right now.",
            }
          : null,
      );
    }
  }

  return (
    <div className="space-y-6">
      <input
        ref={replaceInputRef}
        type="file"
        accept="application/pdf,image/jpeg,image/png,image/webp,.pdf,.jpg,.jpeg,.png,.webp"
        className="sr-only"
        onChange={(e) => void handleReplaceFile(e)}
      />

      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-1">
          <h1 className="text-3xl font-bold tracking-[-0.03em] text-ink sm:text-[34px]">
            Smart Fix{" "}
            <span className="font-serif text-[1.1em] font-normal italic text-electric">
              Center
            </span>
          </h1>
          <p className="text-sm text-ink-muted">
            Prioritized fixes grouped by backend severity. Critical and error
            findings stay open until revalidation confirms the resolution.
          </p>
        </div>

        <button
          type="button"
          disabled={revalidating || replacingDocId !== null || !hasConfirmedRequirements}
          onClick={() => void handleRevalidate()}
          className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg bg-electric px-4 text-xs font-semibold text-white ss-transition hover:bg-electric-hover disabled:cursor-not-allowed disabled:opacity-50"
        >
          {revalidating ? (
            <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
          ) : (
            <RefreshCw className="size-3.5" aria-hidden="true" />
          )}
          {revalidating ? "Revalidating..." : "Revalidate application"}
        </button>
      </div>

      {progressNote ? (
        <div
          role="status"
          className="flex items-center gap-2 rounded-xl border border-rule bg-porcelain-subtle px-4 py-2.5 text-xs font-medium text-ink"
        >
          <Loader2
            className="size-3.5 shrink-0 animate-spin text-electric"
            aria-hidden="true"
          />
          <span>{progressNote}</span>
        </div>
      ) : null}

      {/* Stale / Pending revalidation banner */}
      {isStale ? (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-warning-border bg-warning-bg px-4 py-3 text-xs"
        >
          <div className="flex items-start gap-2">
            <AlertTriangle
              className="mt-0.5 size-4 shrink-0 text-warning"
              aria-hidden="true"
            />
            <p className="leading-relaxed text-ink">
              <strong className="text-warning">
                Revalidation needed:
              </strong>{" "}
              A document replacement or rule change occurred. Existing findings
              remain open until a fresh revalidation run confirms the fix.
            </p>
          </div>
          {onNavigateTab ? (
            <button
              type="button"
              onClick={() => onNavigateTab("analysis")}
              className="font-semibold text-electric hover:underline"
            >
              View readiness report
            </button>
          ) : null}
        </div>
      ) : null}

      {/* Action feedback banner */}
      {banner ? (
        banner.tone === "err" ? (
          <ErrorStateBanner
            title={banner.title}
            message={banner.message}
            onRetry={
              banner.retryable ? () => void handleRevalidate() : undefined
            }
          />
        ) : (
          <div
            role="status"
            className={cn(
              "rounded-xl border px-4 py-3 text-xs",
              banner.tone === "ok"
                ? "border-success-border bg-success-bg text-success"
                : "border-info-border bg-info-bg text-ink",
            )}
          >
            <strong className="font-semibold">{banner.title}:</strong>{" "}
            {banner.message}
          </div>
        )
      ) : null}

      {/* Filter toolbar */}
      {findings.length > 0 ? (
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative w-full sm:max-w-xs">
            <Search
              className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-subtle"
              aria-hidden="true"
            />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search issues..."
              aria-label="Search Smart Fix issues"
              className="h-9 w-full rounded-lg border border-rule-strong bg-card pl-9 pr-3 text-sm text-ink placeholder:text-ink-subtle outline-none focus:border-electric focus:ring-3 focus:ring-electric-tint"
            />
          </div>

          <div
            className="flex flex-wrap gap-1.5"
            role="group"
            aria-label="Filter by issue status"
          >
            {(
              [
                ["all", "All"],
                ["open", "Open"],
                ["acknowledged", "Acknowledged"],
                ["resolved", "Resolved"],
                ["dismissed", "Dismissed"],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setStatusFilter(key)}
                className={cn(
                  "rounded-full border px-3 py-1 text-xs font-medium ss-transition",
                  statusFilter === key
                    ? "border-electric bg-electric text-white"
                    : "border-rule-strong bg-card text-ink-muted hover:border-ink hover:text-ink",
                )}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      ) : null}

      {/* Findings list grouped strictly by severity */}
      {findings.length === 0 ? (
        <EmptyStatePanel
          title="No active findings to fix"
          description="Run Readiness Analysis after uploading documents to inspect actionable issues here."
          action={
            onNavigateTab ? (
              <button
                type="button"
                onClick={() => onNavigateTab("analysis")}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-electric px-4 text-xs font-semibold text-white hover:bg-electric-hover"
              >
                Open Readiness Report
                <ArrowRight className="size-3.5" aria-hidden="true" />
              </button>
            ) : undefined
          }
        />
      ) : filtered.length === 0 ? (
        <EmptyStatePanel
          title="No issues match this filter"
          description="Clear search or switch status filter back to All."
        />
      ) : (
        <div className="space-y-6">
          {SEVERITY_ORDER.map((severity) => {
            const items = grouped[severity];
            if (items.length === 0) {
              return null;
            }
            const sevMeta = SEVERITY_META[severity];

            return (
              <section key={severity} className="space-y-3">
                <div className="flex items-center gap-2">
                  <StatusPill tone={sevMeta.tone} showDot>
                    {sevMeta.label}
                  </StatusPill>
                  <span className="font-mono text-[11px] text-ink-subtle tabular-nums">
                    {items.length} issue{items.length === 1 ? "" : "s"}
                  </span>
                </div>

                <div className="space-y-3">
                  {items.map((finding) => {
                    const isBusy =
                      busyFindingId === finding.id ||
                      revalidating ||
                      (finding.document_id !== null &&
                        replacingDocId === finding.document_id);
                    const manualResolveAllowed =
                      canManuallyResolveFinding(finding);
                    const revMeta =
                      REVIEW_STATUS_META[finding.user_review_status];
                    const affectedDoc = finding.document_id
                      ? documents.find((d) => d.id === finding.document_id)
                      : null;
                    const crossEv = resolveCrossDocumentEvidence(
                      finding,
                      documents,
                    );
                    const refDoc = crossEv
                      ? documents.find(
                          (d) => d.id === crossEv.referenceDocumentId,
                        )
                      : null;
                    const misDoc = crossEv
                      ? documents.find(
                          (d) => d.id === crossEv.mismatchedDocumentId,
                        )
                      : null;

                    return (
                      <article
                        key={finding.id}
                        className={cn(
                          "space-y-4 rounded-xl border bg-card p-5 shadow-[var(--shadow-paper)]",
                          finding.severity === "critical" ||
                            finding.severity === "error"
                            ? "border-error-border"
                            : finding.severity === "warning"
                              ? "border-warning-border"
                              : "border-rule-strong",
                        )}
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <h3 className="text-[15px] font-bold text-ink">
                                {FINDING_CATEGORY_LABELS[
                                  finding.finding_type
                                ] ?? finding.finding_type}
                              </h3>
                              <StatusPill tone={revMeta.tone}>
                                {revMeta.label}
                              </StatusPill>
                            </div>
                            <p className="text-sm leading-snug text-ink-muted">
                              {finding.description}
                            </p>
                          </div>

                          {affectedDoc ? (
                            <button
                              type="button"
                              onClick={() => void handlePreviewDoc(affectedDoc)}
                              className="inline-flex items-center gap-1 rounded-md border border-rule-strong bg-porcelain px-2.5 py-1 text-xs font-semibold text-ink ss-transition hover:border-electric hover:text-electric"
                            >
                              <Eye className="size-3.5" aria-hidden="true" />
                              Preview
                            </button>
                          ) : null}
                        </div>

                        <p className="text-xs leading-relaxed text-ink-muted">
                          <strong className="font-semibold text-ink">
                            Why it matters:{" "}
                          </strong>
                          {WHY_IT_MATTERS[finding.finding_type]}
                        </p>

                        {/* Side-by-side real extracted evidence comparison */}
                        {crossEv ? (
                          <div className="space-y-2 rounded-xl border border-rule-strong bg-porcelain-recessed p-3.5">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.06em] text-ink-subtle">
                                Side-by-side extracted evidence ·{" "}
                                {crossEv.fieldLabel}
                              </span>
                              {isStale ? (
                                <StatusPill tone="warn">
                                  Prior verification evidence
                                </StatusPill>
                              ) : null}
                            </div>
                            <div className="grid gap-2.5 sm:grid-cols-2">
                              <div className="space-y-1.5 rounded-lg border border-rule-strong bg-card p-3">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="truncate font-mono text-[10.5px] text-ink-subtle">
                                    {crossEv.referenceDocumentName}
                                  </span>
                                  {refDoc ? (
                                    <button
                                      type="button"
                                      disabled={isDocumentDeleting(refDoc)}
                                      onClick={() =>
                                        void handlePreviewDoc(refDoc)
                                      }
                                      className="text-[11px] font-semibold text-electric hover:underline disabled:cursor-not-allowed disabled:opacity-50"
                                    >
                                      {isDocumentDeleting(refDoc)
                                        ? "Removing…"
                                        : "View"}
                                    </button>
                                  ) : null}
                                </div>
                                <div className="rounded-md border border-rule bg-porcelain-subtle px-2.5 py-1.5 text-sm font-semibold text-ink">
                                  {crossEv.referenceValue ??
                                    "Not extracted"}
                                </div>
                              </div>

                              <div className="space-y-1.5 rounded-lg border border-warning-border bg-card p-3">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="truncate font-mono text-[10.5px] text-warning">
                                    {crossEv.mismatchedDocumentName}
                                  </span>
                                  {misDoc ? (
                                    <button
                                      type="button"
                                      disabled={isDocumentDeleting(misDoc)}
                                      onClick={() =>
                                        void handlePreviewDoc(misDoc)
                                      }
                                      className="text-[11px] font-semibold text-electric hover:underline disabled:cursor-not-allowed disabled:opacity-50"
                                    >
                                      {isDocumentDeleting(misDoc)
                                        ? "Removing…"
                                        : "View"}
                                    </button>
                                  ) : null}
                                </div>
                                <div className="rounded-md border border-warning-border bg-warning-bg px-2.5 py-1.5 text-sm font-semibold text-ink">
                                  {crossEv.mismatchedValue ??
                                    "Not extracted"}
                                </div>
                              </div>
                            </div>
                            <p className="text-[11px] text-ink-muted">
                              Never edit or alter official identity documents or
                              certificates. Correct your editable draft form or
                              request a corrected official reissue from the
                              issuing office.
                            </p>
                          </div>
                        ) : null}

                        {/* Recommended action */}
                        {finding.suggested_action ? (
                          <div className="rounded-lg border border-electric-tint bg-electric-wash/75 px-3.5 py-2.5 text-xs leading-relaxed text-ink">
                            <strong className="text-electric">
                              Correction guidance:{" "}
                            </strong>
                            {finding.suggested_action}
                          </div>
                        ) : null}

                        {finding.severity === "error" ||
                        finding.severity === "critical" ? (
                          <div className="flex items-center gap-1.5 text-[11px] text-ink-subtle">
                            <ShieldCheck
                              className="size-3.5 shrink-0 text-electric"
                              aria-hidden="true"
                            />
                            <span>
                              Error and critical findings remain unresolved
                              until document replacement and revalidation confirm
                              the fix.
                            </span>
                          </div>
                        ) : null}

                        {/* Actions */}
                        <div className="flex flex-wrap items-center gap-2 border-t border-rule pt-3">
                          {finding.document_id ? (
                            <button
                              type="button"
                              disabled={isBusy || isDocumentDeleting(affectedDoc)}
                              onClick={() => {
                                setTargetDocId(finding.document_id);
                                setTargetDocLabel(
                                  affectedDoc?.original_filename ?? "document",
                                );
                                replaceInputRef.current?.click();
                              }}
                              className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-lg bg-electric px-3 text-xs font-semibold text-white ss-transition hover:bg-electric-hover disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto"
                            >
                              {replacingDocId === finding.document_id ? (
                                <Loader2
                                  className="size-3.5 animate-spin"
                                  aria-hidden="true"
                                />
                              ) : (
                                <Upload
                                  className="size-3.5"
                                  aria-hidden="true"
                                />
                              )}
                              {replacingDocId === finding.document_id
                                ? "Replacing..."
                                : "Replace document"}
                            </button>
                          ) : finding.finding_type === "missing_document" &&
                            onNavigateTab ? (
                            <button
                              type="button"
                              onClick={() => onNavigateTab("checklist")}
                              className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-lg bg-electric px-3 text-xs font-semibold text-white hover:bg-electric-hover sm:w-auto"
                            >
                              <Upload className="size-3.5" aria-hidden="true" />
                              Upload in checklist
                            </button>
                          ) : null}

                          {finding.user_review_status !== "acknowledged" ? (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() =>
                                void handleReviewStatus(finding, "acknowledged")
                              }
                              className="inline-flex h-8 items-center rounded-lg border border-rule-strong bg-card px-3 text-xs font-semibold text-ink ss-transition hover:border-ink disabled:opacity-50"
                            >
                              Acknowledge
                            </button>
                          ) : null}

                          {finding.user_review_status !== "dismissed" ? (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() =>
                                void handleReviewStatus(finding, "dismissed")
                              }
                              className="inline-flex h-8 items-center rounded-lg border border-rule bg-card px-3 text-xs font-medium text-ink-muted ss-transition hover:border-rule-strong hover:text-ink disabled:opacity-50"
                            >
                              Dismiss
                            </button>
                          ) : null}

                          {finding.user_review_status !== "pending" ? (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() =>
                                void handleReviewStatus(finding, "pending")
                              }
                              className="inline-flex h-8 items-center rounded-lg px-2.5 text-xs font-medium text-ink-muted hover:bg-porcelain-recessed hover:text-ink disabled:opacity-50"
                            >
                              Reopen
                            </button>
                          ) : null}

                          {manualResolveAllowed ? (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() =>
                                void handleReviewStatus(
                                  finding,
                                  "resolved",
                                  true,
                                )
                              }
                              className="inline-flex h-8 items-center rounded-lg border border-success-border bg-success-bg px-3 text-xs font-semibold text-success ss-transition hover:bg-card disabled:opacity-50"
                            >
                              Mark resolved
                            </button>
                          ) : null}

                          {onAskAi ? (
                            <button
                              type="button"
                              onClick={() =>
                                onAskAi(
                                  buildFindingAssistantQuestion({
                                    findingType: finding.finding_type,
                                    findingLabel:
                                      FINDING_CATEGORY_LABELS[
                                        finding.finding_type
                                      ] ?? finding.finding_type,
                                  }),
                                )
                              }
                              className="inline-flex h-8 items-center gap-1 rounded-lg px-2.5 text-xs font-medium text-electric ss-transition hover:bg-electric-wash"
                            >
                              <MessageSquareText
                                className="size-3.5"
                                aria-hidden="true"
                              />
                              Ask AI for help
                            </button>
                          ) : null}
                        </div>
                      </article>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
      )}

      {/* Professional Document Viewer Dialog (Enhancement 04) */}
      <DocumentViewerDialog
        open={Boolean(previewState)}
        title={previewState?.title ?? "Document preview"}
        filename={previewState?.filename ?? ""}
        mimeType={previewState?.mimeType ?? ""}
        url={previewState?.url ?? null}
        loading={previewState?.loading ?? false}
        error={previewState?.error ?? null}
        onClose={() => setPreviewState(null)}
        onRetry={
          previewState?.filename
            ? () => {
                const match = documents.find(
                  (d) => d.original_filename === previewState.filename,
                );
                if (match) void handlePreviewDoc(match);
              }
            : undefined
        }
      />
    </div>
  );
}
