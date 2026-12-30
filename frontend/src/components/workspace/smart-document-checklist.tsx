"use client";

import {
  AlertCircle,
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  ChevronDown,
  ExternalLink,
  FileText,
  Play,
  RefreshCw,
  Search,
  Sparkles,
  Upload,
} from "lucide-react";
import * as React from "react";
import { cn } from "cn";
import {
  ChecklistStatusPill,
  EmptyStatePanel,
  ErrorStateBanner,
  LinearProgress,
  PorcelainDialog,
  StatusPill,
} from "@/components/design-system";
import { getBrowserEdgeClient } from "@/lib/api/browser-edge-client";
import { EdgeFunctionError } from "@/lib/api/edge-client";
import { createClient } from "@/lib/supabase/client";
import {
  formatAcceptedFormats,
  type ChecklistItemViewModel,
  type ChecklistSummaryViewModel,
  type RequirementMandatoryStatus,
  type RequirementProvenance,
} from "@/lib/workspace/checklist-adapter";
import {
  formatDocumentTypeLabel,
  formatFileSize,
  validateDocumentFileForUpload,
} from "@/lib/workspace/document-helpers";
import { uploadDocumentDirectToStorage } from "@/lib/workspace/storage-upload";

type ChecklistFilter = "all" | "missing" | "needs_action" | "ready";

interface SmartDocumentChecklistProps {
  applicationId: string;
  applicationTitle: string;
  applicationTypeName: string | null;
  applicationStatus: string;
  summary: ChecklistSummaryViewModel;
  latestScore: number | null;
  onRefresh: () => void;
  onNavigateTab: (
    tab: "documents" | "requirements" | "analysis" | "fixes",
  ) => void;
  onOpenMobileAssistant?: () => void;
}

const MANDATORY_GROUPS: readonly {
  key: RequirementMandatoryStatus;
  title: string;
}[] = [
  { key: "required", title: "Required documents" },
  { key: "optional", title: "Optional documents" },
  { key: "unspecified", title: "Confirmed checklist items" },
];

function ProvenancePill({ provenance }: { provenance: RequirementProvenance }) {
  if (provenance === "verified_official") {
    return (
      <StatusPill tone="ok" showDot>
        Verified official guidance
      </StatusPill>
    );
  }
  if (provenance === "user_confirmed") {
    return <StatusPill tone="ok">Confirmed</StatusPill>;
  }
  if (provenance === "starter_unverified") {
    return (
      <StatusPill tone="warn" className="border-dashed bg-warning-bg/70">
        Unverified starter guidance
      </StatusPill>
    );
  }
  if (provenance === "rejected") {
    return <StatusPill tone="neutral">Excluded</StatusPill>;
  }
  return (
    <StatusPill tone="info" className="border-dashed">
      AI proposed
    </StatusPill>
  );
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

function MandatoryBadge({ status }: { status: RequirementMandatoryStatus }) {
  if (status === "required") {
    return <StatusPill tone="neutral">Required</StatusPill>;
  }
  if (status === "optional") {
    return <StatusPill tone="neutral">Optional</StatusPill>;
  }
  return null;
}

export function SmartDocumentChecklist({
  applicationId,
  applicationTitle,
  applicationTypeName,
  applicationStatus,
  summary,
  latestScore,
  onRefresh,
  onNavigateTab,
  onOpenMobileAssistant,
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
  const [busyLabel, setBusyLabel] = React.useState<string | null>(null);
  const [banner, setBanner] = React.useState<{
    tone: "ok" | "err" | "info";
    title: string;
    message: string;
  } | null>(null);
  const [previewState, setPreviewState] = React.useState<{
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
      if (!matchesQ) {
        return false;
      }
      if (filter === "missing") {
        return item.status === "not_uploaded";
      }
      if (filter === "needs_action") {
        return (
          item.status === "needs_correction" ||
          item.status === "unable_to_verify"
        );
      }
      if (filter === "ready") {
        return item.status === "ready";
      }
      return true;
    });
  }, [summary.confirmedItems, filter, query]);

  async function handleFileSelected(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    const action = targetAction;
    if (!file || !action) {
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
        title: "File rejected before upload",
        message: validation.error ?? "Invalid file format or size.",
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
        setBanner({
          tone: "ok",
          title: "Document replaced",
          message: `Uploaded "${file.name}". Prior verification runs were marked stale — run Readiness Analysis to revalidate.`,
        });
      } else {
        setBanner({
          tone: "ok",
          title: "Uploaded to private storage",
          message: `"${file.name}" was saved privately. Run Classify/Extract in Documents or run Readiness Analysis.`,
        });
      }
      onRefresh();
    } catch (err) {
      setBanner({
        tone: "err",
        title: action.mode === "replace" ? "Replace failed" : "Upload failed",
        message: formatEdgeActionError(
          err,
          "Unable to complete file upload.",
        ),
      });
    } finally {
      setBusyLabel(null);
      setTargetAction(null);
      event.target.value = "";
    }
  }

  async function handlePreviewDocument(item: ChecklistItemViewModel) {
    const doc = item.matchedDocument;
    if (!doc) {
      return;
    }
    setPreviewState({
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

      setPreviewState((prev) =>
        prev ? { ...prev, loading: false, url: data.signedUrl } : null,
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
    setBusyLabel("Running readiness analysis…");
    try {
      const edge = getBrowserEdgeClient();
      await edge.analyzeApplication({ applicationId });
      setBanner({
        tone: "ok",
        title: "Readiness analysis completed",
        message:
          "Updated scores and verification findings have been recorded.",
      });
      onRefresh();
      onNavigateTab("analysis");
    } catch (err) {
      setBanner({
        tone: "err",
        title: "Analysis could not complete",
        message: formatEdgeActionError(
          err,
          "Confirm Edge Functions and migration 0004 are deployed.",
        ),
      });
    } finally {
      setBusyLabel(null);
    }
  }

  function renderChecklistCard(
    item: ChecklistItemViewModel,
    isStarterGuidance: boolean,
  ) {
    const isExpanded = expandedId === item.id;
    const doc = item.matchedDocument;

    return (
      <article
        key={item.id}
        className={cn(
          "overflow-hidden rounded-[10px] border bg-card ss-transition",
          isStarterGuidance
            ? "border-dashed border-warning-border bg-warning-bg/20"
            : item.status === "needs_correction"
              ? "border-error-border"
              : item.status === "unable_to_verify"
                ? "border-warning-border"
                : isExpanded
                  ? "border-rule-strong shadow-[var(--shadow-paper)]"
                  : "border-rule hover:border-rule-strong",
        )}
      >
        <div className="flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-5">
          <div className="flex min-w-0 flex-1 items-start gap-3">
            <span
              aria-hidden="true"
              className={cn(
                "mt-0.5 grid size-9 shrink-0 place-items-center rounded-lg border",
                isStarterGuidance
                  ? "border-warning-border bg-warning-bg text-warning"
                  : "border-rule bg-porcelain text-ink-muted",
              )}
            >
              {isStarterGuidance ? (
                <BookOpen className="size-4" />
              ) : (
                <FileText className="size-4" />
              )}
            </span>

            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-[15px] font-bold tracking-tight text-ink">
                  {item.title}
                </h3>
                <ProvenancePill provenance={item.provenance} />
                {!isStarterGuidance ? (
                  <MandatoryBadge status={item.mandatoryStatus} />
                ) : null}
              </div>

              <p className="text-[13px] leading-snug text-ink-muted">
                {item.purpose}
              </p>

              <div className="flex flex-wrap items-center gap-2 pt-0.5">
                <ChecklistStatusPill status={item.status} />
                {doc ? (
                  <span className="font-mono text-[11px] text-ink-subtle">
                    {doc.original_filename} · {formatFileSize(doc.file_size)}
                  </span>
                ) : null}
              </div>
            </div>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2 sm:flex-col sm:items-end lg:flex-row lg:items-center">
            {doc ? (
              <button
                type="button"
                onClick={() => void handlePreviewDocument(item)}
                className="inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 text-[13px] font-semibold text-electric ss-transition hover:bg-electric-wash"
              >
                View
                <ArrowUpRight className="size-3.5" aria-hidden="true" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setTargetAction({
                    mode: "upload",
                    label: item.title,
                  });
                  fileInputRef.current?.click();
                }}
                className="inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 text-[13px] font-semibold text-electric ss-transition hover:bg-electric-wash"
              >
                Upload
                <ArrowUpRight className="size-3.5" aria-hidden="true" />
              </button>
            )}

            <button
              type="button"
              aria-expanded={isExpanded}
              aria-label={
                isExpanded
                  ? `Collapse details for ${item.title}`
                  : `Expand details for ${item.title}`
              }
              onClick={() => setExpandedId(isExpanded ? null : item.id)}
              className="grid size-8 place-items-center rounded-lg border border-rule text-ink-muted ss-transition hover:border-ink hover:text-ink"
            >
              <ChevronDown
                className={cn(
                  "size-4 transition-transform duration-200",
                  isExpanded && "rotate-180",
                )}
                aria-hidden="true"
              />
            </button>
          </div>
        </div>

        {isExpanded ? (
          <div className="space-y-4 border-t border-rule bg-porcelain-subtle px-4 py-4 text-xs sm:px-5">
            {item.obtainInstructions ? (
              <div className="space-y-1 rounded-lg border border-rule bg-card p-3">
                <span className="font-mono text-[10px] uppercase tracking-[0.06em] text-ink-subtle">
                  How to obtain
                </span>
                <p className="leading-relaxed text-ink">
                  {item.obtainInstructions}
                </p>
              </div>
            ) : null}

            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <div className="space-y-1">
                <span className="font-mono text-[10px] uppercase tracking-[0.06em] text-ink-subtle">
                  Document category &amp; formats
                </span>
                <p className="font-medium text-ink">
                  {formatDocumentTypeLabel(item.requiredDocumentType)}
                </p>
                {item.acceptedFormats && item.acceptedFormats.length > 0 ? (
                  <p className="font-mono text-[11px] text-ink-muted">
                    Accepted:{" "}
                    {formatAcceptedFormats(item.acceptedFormats).join(", ")}
                  </p>
                ) : (
                  <p className="font-mono text-[11px] text-ink-subtle">
                    System upload limit: PDF, JPEG, PNG, WebP · 15 MiB max for
                    AI extraction
                  </p>
                )}
              </div>

              {item.validityGuidance ? (
                <div className="space-y-1">
                  <span className="font-mono text-[10px] uppercase tracking-[0.06em] text-ink-subtle">
                    Validity guidance
                  </span>
                  <p className="leading-relaxed text-ink">
                    {item.validityGuidance}
                  </p>
                </div>
              ) : null}

              <div className="space-y-1.5">
                <span className="font-mono text-[10px] uppercase tracking-[0.06em] text-ink-subtle">
                  Official source
                </span>
                <div>
                  {item.officialSourceVerified && item.officialSourceUrl ? (
                    <a
                      href={item.officialSourceUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 rounded-[4px] border border-success-border bg-success-bg px-2 py-0.5 text-[11px] font-medium text-success hover:underline"
                    >
                      Verified official source
                      <ExternalLink className="size-3" aria-hidden="true" />
                    </a>
                  ) : (
                    <StatusPill tone="warn">
                      Source not yet verified
                    </StatusPill>
                  )}
                </div>
              </div>
            </div>

            {isStarterGuidance ? (
              <p className="rounded-lg border border-dashed border-warning-border bg-warning-bg px-3 py-2 text-[11.5px] leading-relaxed text-ink">
                <strong className="font-semibold text-warning">
                  Non-authoritative starter guidance:
                </strong>{" "}
                This template is labeled{" "}
                <code className="font-mono text-[11px]">starter_unverified</code>{" "}
                and is excluded from confirmed readiness checks until verified
                against official guidelines.
              </p>
            ) : null}

            {item.activeFindings.length > 0 ? (
              <div className="space-y-2 rounded-lg border border-error-border bg-error-bg p-3">
                <div className="flex items-center gap-1.5 font-semibold text-error">
                  <AlertCircle className="size-3.5" aria-hidden="true" />
                  <span>
                    {item.activeFindings.length} open finding
                    {item.activeFindings.length > 1 ? "s" : ""}
                  </span>
                </div>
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

            <div className="flex flex-wrap items-center gap-2 border-t border-rule pt-3">
              {doc ? (
                <button
                  type="button"
                  onClick={() => {
                    setTargetAction({
                      mode: "replace",
                      oldDocumentId: doc.id,
                      label: item.title,
                    });
                    fileInputRef.current?.click();
                  }}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-rule-strong bg-card px-3 text-xs font-semibold text-ink ss-transition hover:border-ink hover:bg-porcelain-recessed"
                >
                  <RefreshCw className="size-3.5" aria-hidden="true" />
                  Replace file
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setTargetAction({
                      mode: "upload",
                      label: item.title,
                    });
                    fileInputRef.current?.click();
                  }}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-electric px-3 text-xs font-semibold text-white ss-transition hover:bg-electric-hover"
                >
                  <Upload className="size-3.5" aria-hidden="true" />
                  Select file to upload
                </button>
              )}
              <button
                type="button"
                onClick={() => onNavigateTab("documents")}
                className="inline-flex h-8 items-center rounded-lg px-2.5 text-xs font-medium text-ink-muted hover:bg-porcelain-recessed hover:text-ink"
              >
                Manage in Documents
              </button>
            </div>
          </div>
        ) : null}
      </article>
    );
  }

  const appStatusTone =
    applicationStatus === "ready"
      ? "ok"
      : applicationStatus === "needs_attention"
        ? "err"
        : "info";

  const showGroupHeaders =
    filteredConfirmed.some((i) => i.mandatoryStatus === "optional") ||
    filteredConfirmed.some((i) => i.mandatoryStatus === "required");

  return (
    <div className="space-y-6">
      <input
        ref={fileInputRef}
        type="file"
        accept="application/pdf,image/jpeg,image/png,image/webp,.pdf,.jpg,.jpeg,.png,.webp"
        className="sr-only"
        onChange={(e) => void handleFileSelected(e)}
      />

      {/* Breadcrumb + Heading */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-subtle">
          <div className="flex flex-wrap items-center gap-1.5">
            <span>Applications</span>
            <span aria-hidden="true">/</span>
            <span className="font-medium text-ink">{applicationTitle}</span>
            {applicationTypeName ? (
              <>
                <span aria-hidden="true">·</span>
                <span>{applicationTypeName}</span>
              </>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <StatusPill tone={appStatusTone} showDot>
              {applicationStatus.replace(/_/g, " ")}
            </StatusPill>
            {latestScore !== null ? (
              <StatusPill tone="neutral" className="tabular-nums">
                Score {latestScore}/100
              </StatusPill>
            ) : null}
          </div>
        </div>

        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div className="space-y-1">
            <h1 className="text-3xl font-bold tracking-[-0.03em] text-ink sm:text-[34px]">
              Your document{" "}
              <span className="font-serif text-[1.1em] font-normal italic text-electric">
                checklist
              </span>
            </h1>
            <p className="text-sm text-ink-muted">
              Confirmed rules drive readiness checks. Starter guidance stays
              clearly separated until verified.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {onOpenMobileAssistant ? (
              <button
                type="button"
                onClick={onOpenMobileAssistant}
                className="hidden h-9 items-center gap-1.5 rounded-lg border border-rule-strong bg-card px-3 text-xs font-semibold text-ink ss-transition hover:border-electric hover:text-electric lg:inline-flex xl:hidden"
              >
                <Sparkles className="size-3.5 text-electric" aria-hidden="true" />
                AI Assistant
              </button>
            ) : null}

            <button
              type="button"
              disabled={busyLabel !== null || summary.totalConfirmed === 0}
              onClick={() => void handleRunAnalysis()}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-electric px-3.5 text-xs font-semibold text-white ss-transition hover:bg-electric-hover disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Play className="size-3.5" aria-hidden="true" />
              {busyLabel ? busyLabel : "Run readiness analysis"}
            </button>
          </div>
        </div>
      </div>

      {/* Completion Progress Bar (strictly confirmed requirements) */}
      <div className="space-y-2">
        <LinearProgress
          value={summary.uploadedConfirmed}
          max={Math.max(1, summary.totalConfirmed)}
          tone={
            summary.totalConfirmed > 0 &&
            summary.uploadedConfirmed === summary.totalConfirmed
              ? "ok"
              : "electric"
          }
        />
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="font-medium text-electric">
            {summary.uploadedConfirmed} of {summary.totalConfirmed} confirmed
            documents uploaded
          </span>
          <span className="font-mono text-ink-subtle tabular-nums">
            {summary.readyConfirmed} ready · {summary.needsActionConfirmed} need
            action · {summary.missingConfirmed} missing
          </span>
        </div>
      </div>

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

      {/* Filter & Search Bar */}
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
            placeholder="Search checklist..."
            aria-label="Search checklist documents"
            className="h-9 w-full rounded-lg border border-rule-strong bg-card pl-9 pr-3 text-sm text-ink placeholder:text-ink-subtle outline-none focus:border-electric focus:ring-3 focus:ring-electric-tint"
          />
        </div>

        <div
          className="flex flex-wrap gap-1.5"
          role="group"
          aria-label="Filter checklist"
        >
          {(
            [
              ["all", "All"],
              ["missing", `Missing (${summary.missingConfirmed})`],
              [
                "needs_action",
                `Needs action (${summary.needsActionConfirmed})`,
              ],
              ["ready", `Ready (${summary.readyConfirmed})`],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setFilter(key)}
              className={cn(
                "rounded-full border px-3 py-1 text-xs font-medium ss-transition",
                filter === key
                  ? "border-electric bg-electric text-white"
                  : "border-rule-strong bg-card text-ink-muted hover:border-ink hover:text-ink",
              )}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Confirmed Checklist Rows (strictly grouped by `is_mandatory`, never conditional) */}
      {summary.totalConfirmed === 0 ? (
        <EmptyStatePanel
          title="No confirmed requirements yet"
          description="Review official guidelines or upload a guideline PDF in the Requirements tab, then confirm each rule before readiness analysis."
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
          description="Clear the search query or switch back to All."
        />
      ) : (
        <div className="space-y-6">
          {MANDATORY_GROUPS.map((group) => {
            const items = filteredConfirmed.filter(
              (i) => i.mandatoryStatus === group.key,
            );
            if (items.length === 0) {
              return null;
            }
            return (
              <section key={group.key} className="space-y-2.5">
                {showGroupHeaders ? (
                  <h2 className="font-mono text-[11px] uppercase tracking-[0.06em] text-ink-subtle">
                    {group.title} ({items.length})
                  </h2>
                ) : null}
                <div className="space-y-3">
                  {items.map((item) => renderChecklistCard(item, false))}
                </div>
              </section>
            );
          })}
        </div>
      )}

      {/* Unverified Starter Template Guidance (explicitly separated, non-authoritative) */}
      {summary.starterGuidanceItems.length > 0 ? (
        <section className="space-y-3 border-t border-rule pt-5">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-mono text-[11px] uppercase tracking-[0.06em] text-warning">
                Starter template guidance ({summary.starterGuidanceItems.length})
              </h2>
              <StatusPill tone="warn" className="border-dashed">
                starter_unverified
              </StatusPill>
            </div>
            <p className="text-xs text-ink-muted">
              Reference guidance only — NOT confirmed authoritative
              requirements and excluded from readiness scoring.
            </p>
          </div>
          <div className="space-y-3">
            {summary.starterGuidanceItems.map((item) =>
              renderChecklistCard(item, true),
            )}
          </div>
        </section>
      ) : null}

      {/* AI-Generated / Draft Suggestions Banner */}
      {summary.proposedItems.length > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-info-border border-dashed bg-info-bg px-4 py-3.5 text-xs">
          <div className="space-y-0.5">
            <p className="font-semibold text-ink">
              {summary.proposedItems.length} unconfirmed AI suggestion
              {summary.proposedItems.length > 1 ? "s" : ""} awaiting review
            </p>
            <p className="text-ink-muted">
              Extracted draft suggestions are excluded from readiness checks
              until you confirm them.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigateTab("requirements")}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-electric-tint bg-card px-3 font-semibold text-electric ss-transition hover:bg-electric-wash"
          >
            Review drafts
            <ArrowRight className="size-3.5" aria-hidden="true" />
          </button>
        </div>
      ) : null}

      {/* Authenticated Short-Lived Signed URL Preview Dialog */}
      <PorcelainDialog
        open={Boolean(previewState)}
        onClose={() => setPreviewState(null)}
        title={previewState?.title ?? "Document preview"}
        description={previewState?.filename}
        footer={
          previewState?.url ? (
            <a
              href={previewState.url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-electric px-3 text-xs font-semibold text-white hover:bg-electric-hover"
            >
              Open in new tab
              <ExternalLink className="size-3.5" aria-hidden="true" />
            </a>
          ) : undefined
        }
      >
        {previewState?.loading ? (
          <p className="py-6 text-center text-xs text-ink-muted">
            Generating short-lived signed preview URL…
          </p>
        ) : previewState?.error ? (
          <ErrorStateBanner
            title="Preview unavailable"
            message={previewState.error}
          />
        ) : previewState?.url ? (
          previewState.mimeType.startsWith("image/") ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={previewState.url}
              alt={previewState.title}
              className="max-h-[420px] w-full rounded-lg border border-rule bg-porcelain object-contain"
            />
          ) : (
            <iframe
              src={previewState.url}
              title={previewState.title}
              className="h-[420px] w-full rounded-lg border border-rule bg-porcelain"
            />
          )
        ) : null}
      </PorcelainDialog>
    </div>
  );
}
