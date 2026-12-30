"use client";

import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Loader2,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Upload,
  X,
} from "lucide-react";
import Link from "next/link";
import * as React from "react";
import { cn } from "cn";
import { getBrowserEdgeClient } from "@/lib/api/browser-edge-client";
import {
  confirmDocumentMatch,
  fetchReplacementHistory,
  matchApplicationDocuments,
  promoteResearchToApplication,
  replaceDocumentPreservingHistory,
} from "@/lib/research/client";
import type { ResearchRequirementDto } from "@/lib/research/types";
import {
  EDGE_PROCESSING_MAX_BYTES,
  formatFileSize,
} from "@/lib/workspace/document-helpers";
import {
  AUTHENTICITY_DISCLAIMER,
  type DocumentLifecycleStage,
  type DocumentMatchResultDto,
  LIFECYCLE_STAGES,
  lifecycleStageIndex,
  matchStatusMeta,
  resolveInitialUploadDestination,
} from "@/lib/workspace/document-matching";
import {
  uploadDocumentDirectToStorage,
  type UploadedDocumentRow,
} from "@/lib/workspace/storage-upload";

interface ApplicationOption {
  id: string;
  title: string;
}

interface RequirementUploadDrawerProps {
  requirement: ResearchRequirementDto;
  jobId: string;
  linkedApplicationId?: string | null;
  researchTitle?: string | null;
  applications: ApplicationOption[];
  onClose: () => void;
  onCreateApplicationClick?: () => void;
  onLinkedApplication?: (applicationId: string) => void;
  onDocumentUploaded?: (requirementId: string) => void;
}

export function RequirementUploadDrawer({
  requirement,
  jobId,
  linkedApplicationId = null,
  researchTitle = null,
  applications,
  onClose,
  onCreateApplicationClick,
  onLinkedApplication,
  onDocumentUploaded,
}: RequirementUploadDrawerProps) {
  const initialDest = resolveInitialUploadDestination({
    linkedApplicationId,
    applications,
  });
  const [selectedAppId, setSelectedAppId] = React.useState(
    initialDest.selectedAppId,
  );
  const [linkedAppReqId, setLinkedAppReqId] = React.useState<string | null>(
    null,
  );
  const [uploadedDoc, setUploadedDoc] =
    React.useState<UploadedDocumentRow | null>(null);
  const [stage, setStage] = React.useState<
    | "idle"
    | "promoting"
    | "uploading"
    | "classifying"
    | "extracting"
    | "matching"
    | "done"
  >("idle");
  const [lifecycleStage, setLifecycleStage] =
    React.useState<DocumentLifecycleStage | null>(null);
  const [matchResult, setMatchResult] =
    React.useState<DocumentMatchResultDto | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [authenticityNote, setAuthenticityNote] = React.useState(
    AUTHENTICITY_DISCLAIMER,
  );
  const [replacementHistory, setReplacementHistory] = React.useState<
    Array<{
      documentId: string;
      filename: string;
      replacedAt: string;
      replacedByDocumentId: string;
      newFilename?: string | null;
      newStatus?: string | null;
      missingTarget?: boolean;
    }>
  >([]);
  const [userDecisionState, setUserDecisionState] = React.useState<
    "none" | "confirmed" | "rejected"
  >("none");
  const [confirming, setConfirming] = React.useState(false);
  const [isDragging, setIsDragging] = React.useState(false);
  const fileInputRef = React.useRef<HTMLInputElement>(null);

  // Reset ALL upload, match, and destination state whenever the job, requirement,
  // or linked application changes so switching between PAN Card and NSRIT Scholarship
  // can never retain stale upload context.
  const trackedContextKey = `${jobId}:${requirement.id}:${linkedApplicationId ?? ""}`;
  const [prevContextKey, setPrevContextKey] = React.useState(trackedContextKey);
  if (trackedContextKey !== prevContextKey) {
    setPrevContextKey(trackedContextKey);
    const nextDest = resolveInitialUploadDestination({
      linkedApplicationId,
      applications,
    });
    setSelectedAppId(nextDest.selectedAppId);
    setLinkedAppReqId(null);
    setUploadedDoc(null);
    setStage("idle");
    setLifecycleStage(null);
    setMatchResult(null);
    setError(null);
    setUserDecisionState("none");
    setReplacementHistory([]);
  }

  const isAppLocked = initialDest.isLocked;
  const selectedApp = applications.find((a) => a.id === selectedAppId) ?? null;
  const canUploadToSelectedApp = Boolean(selectedAppId && selectedApp);

  const busy =
    stage === "promoting" ||
    stage === "uploading" ||
    stage === "classifying" ||
    stage === "extracting" ||
    stage === "matching";

  React.useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && !busy) {
        onClose();
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [busy, onClose]);

  // Load persisted replacement history whenever the drawer opens or target app changes.
  React.useEffect(() => {
    if (!selectedAppId) return;
    let cancelled = false;
    async function loadHistory() {
      try {
        const res = await fetchReplacementHistory(selectedAppId);
        if (cancelled) return;
        const flattened = res.chains.flatMap((chain) =>
          chain.links.map((link) => ({
            documentId: link.oldDocumentId,
            filename: link.oldFilename,
            replacedAt: link.replacedAt ?? "",
            replacedByDocumentId: link.newDocumentId,
            newFilename: link.newFilename,
            newStatus: link.newDocumentStatus,
            missingTarget: link.missingTarget,
          })),
        );
        setReplacementHistory(flattened);
      } catch {
        // Ignore gracefully when migration 0014 / research endpoint is not yet deployed.
      }
    }
    void loadHistory();
    return () => {
      cancelled = true;
    };
  }, [selectedAppId]);

  async function processUploadedDocument(
    doc: UploadedDocumentRow,
    appId: string,
    targetAppReqId: string | null,
  ) {
    const edgeClient = getBrowserEdgeClient();

    setStage("classifying");
    setLifecycleStage("uploaded");
    await edgeClient.classifyDocument(doc.id);
    setLifecycleStage("classified");

    setStage("extracting");
    await edgeClient.extractDocument(doc.id);
    setLifecycleStage("extracted");

    setStage("matching");
    const matched = await matchApplicationDocuments(appId);
    setAuthenticityNote(
      matched.readiness.authenticityLimitation || AUTHENTICITY_DISCLAIMER,
    );

    const best =
      (targetAppReqId
        ? matched.matches.find(
            (m) =>
              m.documentId === doc.id && m.requirementId === targetAppReqId,
          )
        : null) ?? matched.matches.find((m) => m.documentId === doc.id) ?? null;

    if (best) {
      setMatchResult(best);
      setLifecycleStage(best.lifecycleStage);
    } else {
      setLifecycleStage("matched");
    }

    setStage("done");
    onDocumentUploaded?.(requirement.id);
  }

  async function handleFileSelected(file: File | null) {
    if (!file || !selectedAppId || busy) return;
    setError(null);
    setMatchResult(null);

    try {
      setStage("promoting");
      const promoted = await promoteResearchToApplication({
        jobId,
        applicationId: selectedAppId,
        requirementIds: [requirement.id],
      });
      onLinkedApplication?.(selectedAppId);
      const appReqId =
        promoted.links.find((l) => l.researchRequirementId === requirement.id)
          ?.applicationRequirementId ?? null;
      setLinkedAppReqId(appReqId);

      setStage("uploading");
      const previousDoc = uploadedDoc;
      const doc = await uploadDocumentDirectToStorage({
        applicationId: selectedAppId,
        file,
      });
      setUploadedDoc(doc);
      setUserDecisionState("none");
      setLifecycleStage("uploaded");

      // Preserve non-destructive replacement history when replacing an existing file.
      if (previousDoc && previousDoc.id !== doc.id) {
        try {
          const rep = await replaceDocumentPreservingHistory({
            applicationId: selectedAppId,
            oldDocumentId: previousDoc.id,
            newDocumentId: doc.id,
          });
          setReplacementHistory((prev) => [
            {
              documentId: previousDoc.id,
              filename: previousDoc.original_filename,
              replacedAt: rep.replacedAt,
              replacedByDocumentId: doc.id,
            },
            ...prev,
          ]);
        } catch (repErr) {
          setError(
            repErr instanceof Error
              ? repErr.message
              : "New document uploaded, but linking replacement history requires migration 0014.",
          );
        }
      }

      // Note: Upload alone is NEVER reported as verified!
      await processUploadedDocument(doc, selectedAppId, appReqId);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Document upload or processing failed. You can retry safely.",
      );
      setStage("idle");
    }
  }

  async function handleRetryProcessing() {
    if (!uploadedDoc || !selectedAppId || busy) return;
    setError(null);
    try {
      await processUploadedDocument(uploadedDoc, selectedAppId, linkedAppReqId);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Retry failed. Try again or upload a clearer PDF/image.",
      );
      setStage("idle");
    }
  }

  async function handleMatchDecision(decision: "confirm" | "reject" | "reset") {
    if (!uploadedDoc || !linkedAppReqId || confirming) return;
    setConfirming(true);
    setError(null);
    try {
      const res = await confirmDocumentMatch({
        documentId: uploadedDoc.id,
        applicationRequirementId: linkedAppReqId,
        decision,
      });
      setAuthenticityNote(res.authenticityNotice || AUTHENTICITY_DISCLAIMER);
      setUserDecisionState(
        decision === "confirm"
          ? "confirmed"
          : decision === "reject"
            ? "rejected"
            : "none",
      );
      setMatchResult((prev) =>
        prev
          ? {
              ...prev,
              matchStatus: res.match.match_status,
              lifecycleStage: res.match.lifecycle_stage,
              reason: res.match.match_reason,
            }
          : prev,
      );
      setLifecycleStage(res.match.lifecycle_stage);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Unable to save match decision. Please try again.",
      );
    } finally {
      setConfirming(false);
    }
  }

  const activeStageIdx = lifecycleStage
    ? lifecycleStageIndex(lifecycleStage)
    : -1;
  const acceptedText =
    requirement.accepted_formats.length > 0
      ? requirement.accepted_formats.join(", ")
      : "application/pdf, image/jpeg, image/png, image/webp";

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Upload document for ${requirement.document_name || requirement.claim_title}`}
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) {
          onClose();
        }
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink/45 p-3 backdrop-blur-[2px] sm:p-4"
    >
      <div className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-2xl border border-rule-strong bg-card p-4 text-ink shadow-sheet sm:p-6">
        <div className="flex items-start justify-between gap-3 border-b border-rule pb-3.5">
          <div className="min-w-0">
            <h3 className="text-base font-semibold text-ink">
              Upload against requirement
            </h3>
            <p className="mt-0.5 truncate text-xs text-ink-muted">
              {requirement.document_name || requirement.claim_title}
            </p>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            aria-label="Close upload dialog"
            className="shrink-0 rounded-lg border border-transparent p-1.5 text-ink-muted transition hover:border-rule hover:bg-porcelain-recessed hover:text-ink disabled:opacity-50"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-4 space-y-4 text-xs">
          {/* Application selector — NEVER silently defaults standalone jobs to applications[0] */}
          {applications.length === 0 ? (
            <div className="rounded-lg border border-rule bg-background p-3.5 text-ink-muted">
              <p>
                Create a dedicated application workspace first so this file is
                stored privately under your account and linked to this
                requirement.
              </p>
              {onCreateApplicationClick ? (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onCreateApplicationClick();
                  }}
                  className="mt-2 inline-flex items-center gap-1.5 rounded-md bg-electric px-3 py-1.5 font-medium text-white hover:bg-electric-hover"
                >
                  Create application workspace
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              ) : null}
            </div>
          ) : (
            <div className="space-y-2.5">
              <label className="block space-y-1">
                <span className="font-medium text-ink">
                  Destination application workspace
                  {isAppLocked ? " (locked to this research)" : " (required)"}
                </span>
                <select
                  value={selectedAppId}
                  disabled={busy || isAppLocked}
                  onChange={(e) => {
                    setSelectedAppId(e.target.value);
                    setLinkedAppReqId(null);
                    setUploadedDoc(null);
                    setMatchResult(null);
                    setLifecycleStage(null);
                    setUserDecisionState("none");
                    setStage("idle");
                    setError(null);
                    setReplacementHistory([]);
                  }}
                  className="h-9 w-full rounded-md border border-rule-strong bg-background px-2.5 text-xs text-ink disabled:opacity-75"
                >
                  {!isAppLocked ? (
                    <option value="">
                      Select an application workspace…
                    </option>
                  ) : null}
                  {applications.map((app) => (
                    <option key={app.id} value={app.id}>
                      {app.title}
                    </option>
                  ))}
                </select>
              </label>

              {selectedApp ? (
                <div className="rounded-lg border border-electric-tint bg-electric-wash px-3 py-2 text-ink">
                  <span className="text-[11px] font-medium text-ink-muted">
                    Uploading to:
                  </span>{" "}
                  <strong className="font-semibold text-ink">
                    {selectedApp.title}
                  </strong>
                </div>
              ) : null}

              {!isAppLocked ? (
                <div
                  role="status"
                  className="rounded-lg border border-warning-border bg-warning-bg px-3 py-2.5 text-[11px] leading-relaxed text-warning"
                >
                  <strong className="font-semibold">
                    {selectedApp
                      ? `Confirm destination before uploading into "${selectedApp.title}".`
                      : "This research is not yet linked to an application workspace."}
                  </strong>{" "}
                  {selectedApp
                    ? `Uploading will attach "${requirement.document_name || requirement.claim_title}"${researchTitle ? ` from ${researchTitle}` : ""} and this file to "${selectedApp.title}".`
                    : "Choose the matching workspace above — or create a dedicated workspace so documents stay strictly separated."}
                  {onCreateApplicationClick ? (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onCreateApplicationClick();
                      }}
                      className="mt-1.5 block font-semibold text-electric hover:underline"
                    >
                      + Create a dedicated application workspace
                    </button>
                  ) : null}
                </div>
              ) : null}
            </div>
          )}

          {/* Formats & max size */}
          <div className="rounded-md border border-rule bg-background p-2.5 text-ink-muted">
            <p>
              <strong className="text-ink">Accepted formats:</strong>{" "}
              {acceptedText}
            </p>
            <p>
              <strong className="text-ink">Max Edge processing size:</strong>{" "}
              {formatFileSize(EDGE_PROCESSING_MAX_BYTES)} (private bucket max 50
              MiB)
            </p>
            <p className="mt-1 text-[11px]">
              Researched requirements are linked as <strong>proposed</strong>{" "}
              until you confirm them in your workspace checklist.
            </p>
          </div>

          {/* Honest 6-stage progress indicator */}
          <div>
            <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-ink-muted">
              Document lifecycle
            </p>
            <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-6">
              {LIFECYCLE_STAGES.map((s, idx) => {
                const done = activeStageIdx >= idx;
                return (
                  <div
                    key={s.key}
                    className={cn(
                      "rounded-md border px-1.5 py-1 text-center text-[10px] font-medium",
                      done
                        ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200"
                        : "border-rule bg-background text-ink-muted",
                    )}
                  >
                    {s.label}
                  </div>
                );
              })}
            </div>
          </div>

          {/* File picker & dropzone */}
          {applications.length > 0 ? (
            <div className="space-y-2.5">
              <input
                ref={fileInputRef}
                type="file"
                accept="application/pdf,image/jpeg,image/png,image/webp"
                className="sr-only"
                onChange={(e) => {
                  const file = e.target.files?.[0] ?? null;
                  void handleFileSelected(file);
                  e.target.value = "";
                }}
              />
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  if (!busy && canUploadToSelectedApp) setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setIsDragging(false);
                  if (busy || !canUploadToSelectedApp) return;
                  const dropped = e.dataTransfer.files?.[0] ?? null;
                  void handleFileSelected(dropped);
                }}
                className={cn(
                  "flex flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed px-4 py-6 text-center transition",
                  isDragging
                    ? "border-electric bg-electric-wash"
                    : "border-rule-strong bg-porcelain hover:border-electric/60",
                  (busy || !canUploadToSelectedApp) && "opacity-75",
                )}
              >
                <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-electric-tint bg-electric-wash text-electric">
                  {busy ? (
                    <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
                  ) : (
                    <Upload className="h-5 w-5" aria-hidden="true" />
                  )}
                </div>
                <div className="space-y-0.5">
                  <p className="text-xs font-semibold text-ink">
                    {busy
                      ? `${stage.charAt(0).toUpperCase()}${stage.slice(1)} document...`
                      : canUploadToSelectedApp
                        ? "Drag and drop your file here"
                        : "Select a destination application above first"}
                  </p>
                  <p className="text-[11px] text-ink-muted">
                    PDF, JPEG, PNG, or WebP · Max{" "}
                    {formatFileSize(EDGE_PROCESSING_MAX_BYTES)} for processing
                  </p>
                </div>
                <button
                  type="button"
                  disabled={busy || !canUploadToSelectedApp}
                  onClick={() => {
                    if (canUploadToSelectedApp) {
                      fileInputRef.current?.click();
                    }
                  }}
                  className="mt-1 inline-flex items-center gap-1.5 rounded-lg bg-electric px-4 py-2 text-xs font-semibold text-white transition hover:bg-electric-hover disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {busy ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Upload className="h-3.5 w-3.5" />
                  )}
                  {busy
                    ? `${stage.charAt(0).toUpperCase()}${stage.slice(1)}...`
                    : uploadedDoc
                      ? "Replace / upload new file"
                      : "Choose file & upload"}
                </button>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                {uploadedDoc && !busy && stage !== "done" ? (
                  <button
                    type="button"
                    onClick={() => void handleRetryProcessing()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-rule-strong bg-card px-3 py-1.5 text-xs font-medium text-ink hover:bg-porcelain-recessed"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    Retry processing (no re-upload)
                  </button>
                ) : (
                  <span />
                )}
                <button
                  type="button"
                  disabled={busy}
                  onClick={onClose}
                  className="rounded-lg border border-rule-strong bg-card px-3 py-1.5 text-xs font-medium text-ink transition hover:bg-porcelain-recessed disabled:opacity-50"
                >
                  {stage === "done" ? "Done" : "Cancel"}
                </button>
              </div>
            </div>
          ) : null}

          {uploadedDoc ? (
            <div className="rounded-md border border-rule bg-background px-3 py-2 text-ink-muted">
              <p className="flex items-center gap-1.5 text-ink">
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                <strong>Stored privately:</strong> {uploadedDoc.original_filename}{" "}
                ({formatFileSize(uploadedDoc.file_size)})
              </p>
              <p className="mt-0.5 text-[11px]">
                Uploading stores the file only — verification requires
                classification, extraction, and matching checks.
              </p>
            </div>
          ) : null}

          {error ? (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-destructive"
            >
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{error}</span>
            </div>
          ) : null}

          {/* Match result */}
          {matchResult ? (
            <div className="space-y-2 rounded-lg border border-rule bg-background p-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold text-ink">Match result:</span>
                <span
                  className={cn(
                    "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold",
                    matchStatusMeta(matchResult.matchStatus).tone === "ok"
                      ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200"
                      : matchStatusMeta(matchResult.matchStatus).tone === "warn"
                        ? "border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-200"
                        : "border-destructive/30 bg-destructive/10 text-destructive",
                  )}
                >
                  {matchStatusMeta(matchResult.matchStatus).tone === "ok" ? (
                    <ShieldCheck className="h-3 w-3" />
                  ) : (
                    <ShieldAlert className="h-3 w-3" />
                  )}
                  {matchStatusMeta(matchResult.matchStatus).label}
                </span>
              </div>
              <p className="text-ink">{matchResult.reason}</p>
              {matchResult.discrepancies.length > 0 ? (
                <ul className="list-disc space-y-0.5 pl-4 text-destructive">
                  {matchResult.discrepancies.map((d, i) => (
                    <li key={i}>{d}</li>
                  ))}
                </ul>
              ) : null}
              <p className="text-ink-muted">
                <strong className="text-ink">Next action:</strong>{" "}
                {matchResult.nextAction}
              </p>
              <p className="text-[11px] text-ink-muted">
                <strong className="text-ink">What was checked:</strong>{" "}
                {matchResult.whatWasChecked.join(" · ")}
              </p>
              <p className="text-[11px] text-ink-muted">
                <strong className="text-ink">Could not be checked:</strong>{" "}
                {matchResult.whatCouldNotBeChecked.join(" · ")}
              </p>

              {/* Explicit user confirmation / rejection / revert controls */}
              {linkedAppReqId ? (
                <div className="flex flex-wrap items-center gap-2 border-t border-rule pt-2.5">
                  {userDecisionState === "confirmed" ? (
                    <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-800 dark:text-emerald-200">
                      User confirmed (not official verification)
                    </span>
                  ) : null}
                  {userDecisionState === "rejected" ? (
                    <span className="rounded-full border border-destructive/30 bg-destructive/10 px-2 py-0.5 text-[10px] font-semibold text-destructive">
                      User rejected match
                    </span>
                  ) : null}
                  {(matchResult.matchStatus === "NEEDS_USER_CONFIRMATION" ||
                    matchResult.matchStatus === "POSSIBLE_MATCH") &&
                  userDecisionState === "none" ? (
                    <>
                      <button
                        type="button"
                        disabled={confirming}
                        onClick={() => void handleMatchDecision("confirm")}
                        className="rounded-md bg-emerald-700 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-emerald-800 disabled:opacity-50"
                      >
                        Confirm match
                      </button>
                      <button
                        type="button"
                        disabled={confirming}
                        onClick={() => void handleMatchDecision("reject")}
                        className="rounded-md border border-destructive/40 bg-background px-2.5 py-1 text-[11px] font-medium text-destructive hover:bg-destructive/10 disabled:opacity-50"
                      >
                        Reject match
                      </button>
                    </>
                  ) : null}
                  {userDecisionState !== "none" ? (
                    <button
                      type="button"
                      disabled={confirming}
                      onClick={() => void handleMatchDecision("reset")}
                      className="rounded-md border border-rule bg-background px-2.5 py-1 text-[11px] font-medium text-ink hover:bg-muted disabled:opacity-50"
                    >
                      Revert decision
                    </button>
                  ) : null}
                </div>
              ) : null}
            </div>
          ) : null}

          {replacementHistory.length > 0 ? (
            <div className="rounded-md border border-rule bg-background p-3">
              <p className="font-semibold text-ink">
                Replacement history (previous files preserved)
              </p>
              <ul className="mt-1.5 space-y-1 text-[11px] text-ink-muted">
                {replacementHistory.map((item) => (
                  <li key={`${item.documentId}-${item.replacedByDocumentId}`}>
                    Replaced <strong>{item.filename}</strong>
                    {item.newFilename ? (
                      <>
                        {" "}→ <strong>{item.newFilename}</strong>
                        {item.newStatus ? ` (${item.newStatus})` : ""}
                      </>
                    ) : item.missingTarget ? (
                      " → (replacement record unavailable)"
                    ) : null}
                    {item.replacedAt
                      ? ` · ${new Date(item.replacedAt).toLocaleString()}`
                      : ""}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          <p className="rounded-md border border-rule bg-background/70 px-3 py-2 text-[11px] text-ink-muted">
            {authenticityNote}
          </p>

          {selectedAppId && stage === "done" ? (
            <div className="flex justify-end">
              <Link
                href={`/dashboard/applications/${selectedAppId}`}
                className="inline-flex items-center gap-1.5 rounded-md border border-rule bg-background px-3 py-1.5 font-medium text-primary hover:underline"
              >
                Open application workspace
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
