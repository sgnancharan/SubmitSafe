"use client";

import {
  AlertCircle,
  ArrowRight,
  BookOpen,
  ChevronDown,
  ExternalLink,
  FileText,
  MessageSquareText,
  Play,
  RefreshCw,
  Search,
  Upload,
} from "lucide-react";
import Link from "next/link";
import * as React from "react";
import { cn } from "cn";
import {
  ChecklistStatusPill,
  EmptyStatePanel,
  ErrorStateBanner,
  LinearProgress,
} from "@/components/design-system";
import { DocumentViewerDialog } from "@/components/workspace/document-viewer-dialog";
import { JourneyIndicator } from "@/components/workspace/journey-indicator";
import { getBrowserEdgeClient } from "@/lib/api/browser-edge-client";
import { EdgeFunctionError } from "@/lib/api/edge-client";
import { createClient } from "@/lib/supabase/client";
import {
  formatAcceptedFormats,
  type ChecklistItemViewModel,
  type ChecklistSummaryViewModel,
  type RequirementProvenance,
} from "@/lib/workspace/checklist-adapter";
import {
  formatDocumentTypeLabel,
  formatFileSize,
  validateDocumentFileForUpload,
} from "@/lib/workspace/document-helpers";
import { buildDocumentAssistantQuestion } from "@/lib/workspace/contextual-assistant";
import type { JourneyStateResult } from "@/lib/workspace/journey-state";
import {
  formatOperationErrorFeedback,
  type OperationFeedbackItem,
} from "@/lib/workspace/operation-feedback";
import { runAnalysisWithContinuation } from "@/lib/workspace/analysis-continuation";
import {
  canPreviewDocument,
  isDocumentDeleting,
  validateDocumentPreviewUrl,
} from "@/lib/workspace/security-guards";
import { uploadDocumentDirectToStorage } from "@/lib/workspace/storage-upload";

type ChecklistFilter = "all" | "missing" | "needs_action" | "ready";

interface SmartDocumentChecklistProps {
  applicationId: string;
  applicationTitle: string;
  applicationTypeName: string | null;
  applicationStatus: string;
  summary: ChecklistSummaryViewModel;
  latestScore: number | null;
  isRunStale?: boolean;
  hasActiveRun?: boolean;
  blockingFindingsCount?: number;
  journey?: JourneyStateResult;
  onRefresh: () => void;
  onNavigateTab: (
    tab: "documents" | "requirements" | "analysis" | "fixes",
  ) => void;
  onOpenMobileAssistant?: () => void;
  /** Opens contextual AI Assistant with a prefilled safe question (never auto-sends). */
  onAskAi?: (question: string) => void;
  /** Emits structured transient/persistent operation feedback. */
  onNotify?: (item: Omit<OperationFeedbackItem, "id">) => void;
}

function provenanceLabel(provenance: RequirementProvenance): string {
  if (provenance === "verified_official") return "Verified official guidance";
  if (provenance === "user_confirmed") return "Confirmed by you";
  if (provenance === "starter_unverified") return "Unverified starter guidance";
  if (provenance === "rejected") return "Excluded";
  return "AI proposed draft";
}

function formatEdgeActionError(err: unknown, fallback: string): string {
  if (err instanceof EdgeFunctionError) {
    if (err.code === "ANALYSIS_IN_PROGRESS") {
      return "An analysis or revalidation run is already in progress for this application. Please wait briefly and try again.";
    }
    if (err.code === "ANALYSIS_LOCK_LOST" || err.code === "EXTRACTION_LOCK_LOST") {
      return "The processing lease expired and was reclaimed by a newer request. Please retry.";
    }
    if (err.code === "EXTRACTION_IN_PROGRESS") {
      return "A document is currently being extracted. Wait for processing to finish, then retry.";
    }
    if (err.code === "PARTIAL_ANALYSIS_NOT_SUPPORTED") {
      return "Partial-document readiness scoring is not supported. Run analysis across the entire application.";
    }
    return err.message;
  }
  return err instanceof Error ? err.message : fallback;
}

export function SmartDocumentChecklist({
  applicationId,
  applicationTitle,
  applicationTypeName,
  summary,
  latestScore,
  isRunStale = false,
  hasActiveRun = false,
  blockingFindingsCount = 0,
  journey,
  onRefresh,
  onNavigateTab,
  onAskAi,
  onNotify,
}: SmartDocumentChecklistProps) {
  const fileInputRef = React.useRef<HTMLInputElement>(null);
  const [targetAction, setTargetAction] = React.useState<{
    mode: "upload" | "replace";
    oldDocumentId?: string;
    label: string;
  } | null>(null);
  const [filter, setFilter] = React.useState<ChecklistFilter>("all");
  const [query, setQuery] = React.useState("");
  const [expandedId, setExpandedId] = React.useState<string | null>(null);
  const [starterSectionOpen, setStarterSectionOpen] = React.useState(false);
  const [busyLabel, setBusyLabel] = React.useState<string | null>(null);
  const [banner, setBanner] = React.useState<{
    tone: "ok" | "err" | "info";
    title: string;
    message: string;
  } | null>(null);
  const [previewState, setPreviewState] = React.useState<{
    item: ChecklistItemViewModel;
    title: string;
    filename: string;
    url: string | null;
    mimeType: string;
    loading: boolean;
    error: string | null;
  } | null>(null);

  const filteredConfirmed = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    return summary.confirmedItems.filter((item) => {
      const matchesQ =
        !q ||
        item.title.toLowerCase().includes(q) ||
        item.purpose.toLowerCase().includes(q) ||
        item.requiredDocumentType.toLowerCase().includes(q);
      if (!matchesQ) return false;
      if (filter === "missing") return item.status === "not_uploaded";
      if (filter === "needs_action") {
        return (
          item.status === "needs_correction" ||
          item.status === "unable_to_verify"
        );
      }
      if (filter === "ready") return item.status === "ready";
      return true;
    });
  }, [summary.confirmedItems, filter, query]);

  const firstMissingItem = React.useMemo(
    () =>
      summary.confirmedItems.find(
        (i) => i.status === "not_uploaded" && i.mandatoryStatus === "required",
      ) ??
      summary.confirmedItems.find((i) => i.status === "not_uploaded") ??
      null,
    [summary.confirmedItems],
  );

  async function handleFileSelected(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    const action = targetAction;
    if (!file || !action) return;

    setBanner(null);
    const validation = validateDocumentFileForUpload({
      name: file.name,
      type: file.type,
      size: file.size,
    });
    if (!validation.valid) {
      const msg = validation.error ?? "Invalid file format or size.";
      setBanner({
        tone: "err",
        title: "File rejected before upload",
        message: msg,
      });
      onNotify?.({
        key: "file_validation_error",
        tone: "err",
        title: "File rejected before upload",
        message: msg,
        persistent: true,
      });
      event.target.value = "";
      return;
    }

    setBusyLabel(
      action.mode === "replace"
        ? `Replacing ${action.label}…`
        : `Uploading ${action.label}…`,
    );

    try {
      const uploaded = await uploadDocumentDirectToStorage({
        applicationId,
        file,
      });

      if (action.mode === "replace" && action.oldDocumentId) {
        const edge = getBrowserEdgeClient();
        await edge.replaceDocument({
          oldDocumentId: action.oldDocumentId,
          newDocumentId: uploaded.id,
        });
        const msg = `Replacement uploaded for ${action.label}. Revalidate your application to refresh the report.`;
        setBanner({
          tone: "ok",
          title: "Replacement uploaded",
          message: msg,
        });
        onNotify?.({
          key: "doc_replaced",
          tone: "info",
          title: "Replacement uploaded",
          message: msg,
          persistent: false,
        });
      } else {
        const msg = `"${file.name}" uploaded. Verification is still pending.`;
        setBanner({
          tone: "ok",
          title: "Document uploaded",
          message: msg,
        });
        onNotify?.({
          key: "doc_uploaded",
          tone: "ok",
          title: "Document uploaded",
          message: msg,
          persistent: false,
        });
      }
      onRefresh();
    } catch (err) {
      const fb = formatOperationErrorFeedback(
        err,
        "Unable to complete file upload.",
      );
      setBanner({
        tone: "err",
        title: fb.title,
        message: fb.message,
      });
      onNotify?.(fb);
    } finally {
      setBusyLabel(null);
      setTargetAction(null);
      event.target.value = "";
    }
  }

  async function handlePreviewDocument(item: ChecklistItemViewModel) {
    const doc = item.matchedDocument;
    if (!doc) return;
    const access = canPreviewDocument(doc);
    if (!access.allowed) {
      setPreviewState({
        item,
        title: item.title,
        filename: doc.original_filename,
        url: null,
        mimeType: doc.mime_type,
        loading: false,
        error: access.reason,
      });
      return;
    }
    setPreviewState({
      item,
      title: item.title,
      filename: doc.original_filename,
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

  async function handleRunAnalysis() {
    setBanner(null);
    setBusyLabel("Running verification…");
    try {
      const edge = getBrowserEdgeClient();
      const outcome = await runAnalysisWithContinuation({
        client: edge,
        mode: "analyze",
        applicationId,
        onProgress: (p) => {
          setBusyLabel(
            `Analyzing (${p.completedDocuments}/${p.totalDocuments})…`,
          );
        },
      });

      if (!outcome.completed) {
        const msg =
          `Saved partial extraction progress (${outcome.continuation.remainingDocumentCount} document(s) left). Run Verify again to finish.`;
        setBanner({
          tone: "info",
          title: "Verification paused",
          message: msg,
        });
        onNotify?.({
          key: "analysis_partial",
          tone: "info",
          title: "Verification paused",
          message: msg,
          persistent: true,
        });
        onRefresh();
        return;
      }

      setBanner({
        tone: "ok",
        title: "Verification completed",
        message: "Updated readiness score and findings are recorded.",
      });
      onNotify?.({
        key: "analysis_completed",
        tone: "ok",
        title: "Verification completed",
        message: "Updated readiness score and findings are ready to review.",
        persistent: false,
      });
      onRefresh();
      onNavigateTab("analysis");
    } catch (err) {
      const fb = formatOperationErrorFeedback(
        err,
        formatEdgeActionError(
          err,
          "Confirm Edge Functions and migration 0004 are deployed.",
        ),
      );
      setBanner({
        tone: "err",
        title: fb.title,
        message: fb.message,
      });
      onNotify?.(fb);
    } finally {
      setBusyLabel(null);
    }
  }

  // Dominant state-driven primary action (Flaw 08)
  const dominantAction = (() => {
    if (summary.totalConfirmed === 0) {
      return {
        label: "Review requirements",
        icon: ArrowRight,
        onClick: () => onNavigateTab("requirements"),
      };
    }
    if (isRunStale && hasActiveRun) {
      return {
        label: busyLabel ?? "Revalidate",
        icon: RefreshCw,
        onClick: () => void handleRunAnalysis(),
      };
    }
    if (blockingFindingsCount > 0) {
      return {
        label: "Review & fix issue",
        icon: AlertCircle,
        onClick: () => onNavigateTab("fixes"),
      };
    }
    if (firstMissingItem) {
      return {
        label: "Upload missing document",
        icon: Upload,
        onClick: () => {
          setTargetAction({ mode: "upload", label: firstMissingItem.title });
          fileInputRef.current?.click();
        },
      };
    }
    if (summary.proposedItems.length > 0 && !hasActiveRun) {
      return {
        label: "Review requirements",
        icon: ArrowRight,
        onClick: () => onNavigateTab("requirements"),
      };
    }
    return {
      label: busyLabel ?? "Run verification",
      icon: Play,
      onClick: () => void handleRunAnalysis(),
    };
  })();

  const DominantIcon = dominantAction.icon;

  function renderCompactRow(
    item: ChecklistItemViewModel,
    isStarterGuidance: boolean,
  ) {
    const isExpanded = expandedId === item.id;
    const doc = item.matchedDocument;

    return (
      <article
        key={item.id}
        className={cn(
          "bg-card ss-transition",
          isExpanded && "bg-porcelain-subtle/50",
        )}
      >
        {/* Simplified default row: icon + title + essential tag + status + 1 action + expand */}
        <div className="flex items-center justify-between gap-3 px-4 py-3.5 sm:px-5">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <span
              aria-hidden="true"
              className={cn(
                "grid size-8 shrink-0 place-items-center rounded-md",
                isStarterGuidance
                  ? "bg-warning-bg text-warning"
                  : item.status === "not_uploaded"
                    ? "bg-error-bg text-error"
                    : item.status === "ready"
                      ? "bg-success-bg text-success"
                      : "bg-porcelain-recessed text-ink-muted",
              )}
            >
              {isStarterGuidance ? (
                <BookOpen className="size-4" />
              ) : (
                <FileText className="size-4" />
              )}
            </span>

            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                <h3 className="truncate text-[14.5px] font-semibold text-ink">
                  {item.title}
                </h3>
                {!isStarterGuidance && item.mandatoryStatus === "optional" ? (
                  <span className="text-[11px] font-medium text-ink-subtle">
                    Optional
                  </span>
                ) : null}
                {!isStarterGuidance && item.mandatoryStatus === "required" ? (
                  <span className="text-[11px] font-medium text-ink-subtle">
                    Required
                  </span>
                ) : null}
              </div>

              <div className="mt-1 flex flex-wrap items-center gap-2">
                {!isStarterGuidance ? (
                  <ChecklistStatusPill status={item.status} />
                ) : (
                  <span className="text-[11px] font-medium text-warning">
                    Unverified starter guidance
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {!isStarterGuidance ? (
              doc ? (
                <button
                  type="button"
                  disabled={isDocumentDeleting(doc)}
                  onClick={() => void handlePreviewDocument(item)}
                  className="inline-flex h-8 items-center rounded-md px-2.5 text-[12.5px] font-semibold text-electric ss-transition hover:bg-electric-wash disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {isDocumentDeleting(doc) ? "Removing…" : "View"}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setTargetAction({ mode: "upload", label: item.title });
                    fileInputRef.current?.click();
                  }}
                  className="inline-flex h-8 items-center rounded-md bg-electric-wash px-2.5 text-[12.5px] font-semibold text-electric ss-transition hover:bg-electric-tint"
                >
                  Upload
                </button>
              )
            ) : null}

            <button
              type="button"
              aria-expanded={isExpanded}
              aria-label={
                isExpanded
                  ? `Hide details for ${item.title}`
                  : `Show details for ${item.title}`
              }
              onClick={() => setExpandedId(isExpanded ? null : item.id)}
              className="grid size-8 place-items-center rounded-md text-ink-subtle ss-transition hover:bg-porcelain-recessed hover:text-ink"
            >
              <ChevronDown
                className={cn(
                  "size-4 transition-transform duration-150",
                  isExpanded && "rotate-180",
                )}
                aria-hidden="true"
              />
            </button>
          </div>
        </div>

        {/* Progressive disclosure details */}
        {isExpanded ? (
          <div className="space-y-3 border-t border-rule/80 bg-porcelain px-4 py-3.5 text-xs sm:pl-16 sm:pr-5">
            <p className="leading-relaxed text-ink-muted">{item.purpose}</p>

            {item.obtainInstructions ? (
              <div className="space-y-0.5">
                <span className="text-[11px] font-semibold text-ink">
                  How to obtain
                </span>
                <p className="leading-relaxed text-ink-muted">
                  {item.obtainInstructions}
                </p>
              </div>
            ) : null}

            <dl className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              <div>
                <dt className="text-[11px] font-semibold text-ink">
                  Category &amp; formats
                </dt>
                <dd className="text-ink-muted">
                  {formatDocumentTypeLabel(item.requiredDocumentType)}
                  {item.acceptedFormats && item.acceptedFormats.length > 0
                    ? ` · ${formatAcceptedFormats(item.acceptedFormats).join(", ")}`
                    : " · PDF, JPEG, PNG, WebP (15 MiB max)"}
                </dd>
              </div>

              {item.validityGuidance ? (
                <div>
                  <dt className="text-[11px] font-semibold text-ink">
                    Validity guidance
                  </dt>
                  <dd className="text-ink-muted">{item.validityGuidance}</dd>
                </div>
              ) : null}

              <div>
                <dt className="text-[11px] font-semibold text-ink">
                  Source &amp; provenance
                </dt>
                <dd className="space-y-0.5 text-ink-muted">
                  <div>{provenanceLabel(item.provenance)}</div>
                  {item.officialSourceVerified && item.officialSourceUrl ? (
                    <a
                      href={item.officialSourceUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 font-medium text-success hover:underline"
                    >
                      Official link
                      <ExternalLink className="size-3" aria-hidden="true" />
                    </a>
                  ) : (
                    <span className="text-warning">Source not yet verified</span>
                  )}
                </dd>
              </div>
            </dl>

            {doc ? (
              <p className="font-mono text-[11px] text-ink-subtle">
                File: {doc.original_filename} · {formatFileSize(doc.file_size)}
              </p>
            ) : null}

            {item.activeFindings.length > 0 ? (
              <div className="space-y-1 border-l-2 border-error pl-3">
                <p className="font-semibold text-error">
                  {item.activeFindings.length} open finding
                  {item.activeFindings.length > 1 ? "s" : ""}
                </p>
                {item.activeFindings.map((f) => (
                  <p key={f.id} className="text-ink">
                    {f.description}
                  </p>
                ))}
                <button
                  type="button"
                  onClick={() => onNavigateTab("fixes")}
                  className="inline-flex items-center gap-1 font-semibold text-electric hover:underline"
                >
                  Open Smart Fix Center
                  <ArrowRight className="size-3" aria-hidden="true" />
                </button>
              </div>
            ) : null}

            {!isStarterGuidance ? (
              <div className="flex flex-wrap items-center gap-3 pt-1">
                {doc ? (
                  <button
                    type="button"
                    disabled={isDocumentDeleting(doc)}
                    onClick={() => {
                      setTargetAction({
                        mode: "replace",
                        oldDocumentId: doc.id,
                        label: item.title,
                      });
                      fileInputRef.current?.click();
                    }}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-ink hover:text-electric disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <RefreshCw className="size-3.5" aria-hidden="true" />
                    {isDocumentDeleting(doc) ? "Removing…" : "Replace file"}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setTargetAction({ mode: "upload", label: item.title });
                      fileInputRef.current?.click();
                    }}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-electric hover:underline"
                  >
                    <Upload className="size-3.5" aria-hidden="true" />
                    Select file
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onNavigateTab("documents")}
                  className="text-xs font-medium text-ink-subtle hover:text-ink"
                >
                  Manage in Documents
                </button>
                {onAskAi ? (
                  <button
                    type="button"
                    onClick={() =>
                      onAskAi(
                        buildDocumentAssistantQuestion({
                          title: item.title,
                          status: item.status,
                          hasValidityGuidance: Boolean(item.validityGuidance),
                          acceptedFormatLabels: item.acceptedFormats
                            ? formatAcceptedFormats(item.acceptedFormats)
                            : undefined,
                        }),
                      )
                    }
                    className="inline-flex items-center gap-1 text-xs font-medium text-electric hover:underline"
                  >
                    <MessageSquareText className="size-3.5" aria-hidden="true" />
                    Ask AI about this document
                  </button>
                ) : null}
              </div>
            ) : onAskAi ? (
              <div className="pt-1">
                <button
                  type="button"
                  onClick={() =>
                    onAskAi(
                      buildDocumentAssistantQuestion({
                        title: item.title,
                        status: "not_uploaded",
                        hasValidityGuidance: Boolean(item.validityGuidance),
                      }),
                    )
                  }
                  className="inline-flex items-center gap-1 text-xs font-medium text-electric hover:underline"
                >
                  <MessageSquareText className="size-3.5" aria-hidden="true" />
                  Ask AI about this document
                </button>
              </div>
            ) : null}
          </div>
        ) : null}
      </article>
    );
  }

  return (
    <div className="space-y-5">
      <input
        ref={fileInputRef}
        type="file"
        accept="application/pdf,image/jpeg,image/png,image/webp,.pdf,.jpg,.jpeg,.png,.webp"
        className="sr-only"
        onChange={(e) => void handleFileSelected(e)}
      />

      {/* Compact Breadcrumb + Header + Single Dominant Action */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-1.5 text-xs text-ink-subtle">
            <Link
              href="/dashboard?view=applications"
              className="hover:text-ink hover:underline"
            >
              Applications
            </Link>
            <span aria-hidden="true">/</span>
            <span className="truncate font-medium text-ink-muted">
              {applicationTypeName ?? "Application"}
            </span>
          </div>
          <h1 className="truncate text-2xl font-bold tracking-[-0.025em] text-ink sm:text-[26px]">
            {applicationTitle}
          </h1>
        </div>

        <button
          type="button"
          disabled={busyLabel !== null}
          onClick={dominantAction.onClick}
          className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-lg bg-electric px-3.5 text-xs font-semibold text-white ss-transition hover:bg-electric-hover active:scale-[0.985] disabled:cursor-not-allowed disabled:opacity-50"
        >
          <DominantIcon className="size-3.5" aria-hidden="true" />
          {dominantAction.label}
        </button>
      </div>

      {/* Compact Preparation Journey Indicator (Enhancement 02) */}
      {journey ? <JourneyIndicator journey={journey} /> : null}

      {/* Compact Progress Strip (unambiguous metrics; omitted when zero confirmed) */}
      {summary.totalConfirmed === 0 ? (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-info-border bg-info-bg px-3.5 py-2.5 text-xs"
        >
          <span className="text-ink">
            <strong>Requirements not confirmed yet.</strong> Confirm
            requirements before uploading documents or running readiness checks.
          </span>
          <button
            type="button"
            onClick={() => onNavigateTab("requirements")}
            className="font-semibold text-electric hover:underline"
          >
            Review requirements →
          </button>
        </div>
      ) : (
        <div className="space-y-1.5">
          <LinearProgress
            value={summary.uploadedConfirmed}
            max={summary.totalConfirmed}
            tone={
              summary.uploadedConfirmed === summary.totalConfirmed &&
              !isRunStale
                ? "ok"
                : "electric"
            }
          />
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-medium text-ink">
              {summary.uploadedConfirmed} of {summary.totalConfirmed} confirmed
              checklist items uploaded
            </span>
            <span className="font-mono text-[11px] text-ink-subtle tabular-nums">
              {summary.verifiedDocumentsCount} verified
              {summary.totalUploadedDocuments !== summary.uploadedConfirmed
                ? ` · ${summary.totalUploadedDocuments} total files`
                : ""}
              {latestScore !== null
                ? ` · Score ${latestScore}/100${isRunStale ? " (stale)" : ""}`
                : ""}
            </span>
          </div>
        </div>
      )}

      {/* Feedback Banner */}
      {banner ? (
        banner.tone === "err" ? (
          <ErrorStateBanner
            title={banner.title}
            message={banner.message}
            onRetry={() => setBanner(null)}
          />
        ) : (
          <div
            role="status"
            className={cn(
              "rounded-lg border px-3.5 py-2.5 text-xs",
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

      {/* Unclassified Files Notice (never matches by filename alone) */}
      {summary.unclassifiedDocumentsCount > 0 && summary.missingConfirmed > 0 ? (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-warning-border bg-warning-bg/60 px-3.5 py-2.5 text-xs"
        >
          <span className="text-ink">
            <strong>
              {summary.unclassifiedDocumentsCount} uploaded file
              {summary.unclassifiedDocumentsCount > 1 ? "s" : ""} pending
              classification or review.
            </strong>{" "}
            Files are matched from classified content, not filename alone.
          </span>
          <button
            type="button"
            onClick={() => onNavigateTab("documents")}
            className="font-semibold text-electric hover:underline"
          >
            Inspect in Documents →
          </button>
        </div>
      ) : null}

      {/* Compact Draft Proposals Callout */}
      {summary.proposedItems.length > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-dashed border-info-border bg-info-bg px-3.5 py-2.5 text-xs">
          <span className="text-ink">
            <strong>{summary.proposedItems.length}</strong> proposed requirement
            draft{summary.proposedItems.length > 1 ? "s" : ""} awaiting review
            (excluded from readiness).
          </span>
          <button
            type="button"
            onClick={() => onNavigateTab("requirements")}
            className="font-semibold text-electric hover:underline"
          >
            Review drafts →
          </button>
        </div>
      ) : null}

      {/* Search & Subtle Filter Tabs */}
      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative w-full sm:max-w-[240px]">
          <Search
            className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-ink-subtle"
            aria-hidden="true"
          />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter documents..."
            aria-label="Search checklist documents"
            className="h-8 w-full rounded-lg border border-rule bg-card pl-8 pr-2.5 text-xs text-ink placeholder:text-ink-subtle outline-none focus:border-electric"
          />
        </div>

        <div
          className="flex flex-wrap gap-1"
          role="group"
          aria-label="Filter checklist"
        >
          {(
            [
              ["all", "All"],
              ["missing", `Missing (${summary.missingConfirmed})`],
              ["needs_action", `Action (${summary.needsActionConfirmed})`],
              ["ready", `Ready (${summary.readyConfirmed})`],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setFilter(key)}
              className={cn(
                "rounded-md px-2.5 py-1 text-xs font-medium ss-transition",
                filter === key
                  ? "bg-ink text-porcelain"
                  : "text-ink-muted hover:bg-porcelain-recessed hover:text-ink",
              )}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Confirmed Checklist Rows — flat container with hairline dividers (Flaw 09) */}
      {summary.totalConfirmed === 0 ? (
        <EmptyStatePanel
          title="No confirmed requirements yet"
          description="Confirm requirements in the Requirements tab before uploading documents or running verification."
          action={
            <button
              type="button"
              onClick={() => onNavigateTab("requirements")}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-electric px-4 text-xs font-semibold text-white ss-transition hover:bg-electric-hover"
            >
              Review requirements
              <ArrowRight className="size-3.5" aria-hidden="true" />
            </button>
          }
        />
      ) : filteredConfirmed.length === 0 ? (
        <EmptyStatePanel
          title="No checklist rows match this filter"
          description="Clear the search filter or switch back to All."
        />
      ) : (
        <div className="divide-y divide-rule overflow-hidden rounded-xl border border-rule bg-card">
          {filteredConfirmed.map((item) => renderCompactRow(item, false))}
        </div>
      )}

      {/* Remaining Non-Duplicate Starter Guidance (compact collapsible) */}
      {summary.starterGuidanceItems.length > 0 ? (
        <section className="overflow-hidden rounded-xl border border-dashed border-warning-border bg-warning-bg/25">
          <button
            type="button"
            aria-expanded={starterSectionOpen}
            onClick={() => setStarterSectionOpen((prev) => !prev)}
            className="flex w-full items-center justify-between gap-2 px-4 py-3 text-left text-xs"
          >
            <span className="font-medium text-warning">
              Additional unverified starter guidance (
              {summary.starterGuidanceItems.length})
              <span className="ml-1.5 font-normal text-ink-muted">
                · Not counted in readiness
              </span>
            </span>
            <ChevronDown
              className={cn(
                "size-4 shrink-0 text-warning transition-transform",
                starterSectionOpen && "rotate-180",
              )}
              aria-hidden="true"
            />
          </button>
          {starterSectionOpen ? (
            <div className="divide-y divide-rule border-t border-warning-border/60 bg-card">
              {summary.starterGuidanceItems.map((item) =>
                renderCompactRow(item, true),
              )}
            </div>
          ) : null}
        </section>
      ) : null}

      {summary.suppressedStarterCount > 0 ? (
        <p className="text-[11px] text-ink-subtle">
          {summary.suppressedStarterCount} duplicate starter template
          {summary.suppressedStarterCount > 1 ? "s" : ""} hidden because an
          equivalent confirmed requirement already exists.
        </p>
      ) : null}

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
          previewState?.item
            ? () => void handlePreviewDocument(previewState.item)
            : undefined
        }
      />
    </div>
  );
}
