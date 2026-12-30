"use client";

import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Check,
  FileText,
  GraduationCap,
  Award,
  SlidersHorizontal,
  Loader2,
  ShieldCheck,
  Upload,
  X,
} from "lucide-react";
import * as React from "react";
import { cn } from "cn";
import { ErrorStateBanner, StatusPill } from "@/components/design-system";
import { promoteResearchToApplication } from "@/lib/research/client";
import {
  type CreateApplicationFromResearchContext,
  importResearchIntoNewApplication,
} from "@/lib/research/readiness";
import { createClient } from "@/lib/supabase/client";
import {
  validateApplicationDraft,
} from "@/lib/workspace/dashboard-helpers";
import type {
  ApplicationSummary,
  ApplicationTypeSummary,
  SystemRequirementSummary,
} from "@/lib/workspace/server-queries";

interface CreateApplicationFlowProps {
  open: boolean;
  onClose: () => void;
  applicationTypes: ApplicationTypeSummary[];
  starterTemplates: SystemRequirementSummary[];
  researchContext?: CreateApplicationFromResearchContext | null;
  onCreated: (
    created: ApplicationSummary,
    meta?: { fromResearch?: boolean; importedCount?: number },
  ) => void;
}

type CreationStep = 1 | 2 | 3;

const STEP_META: readonly { step: CreationStep; label: string }[] = [
  { step: 1, label: "Application details" },
  { step: 2, label: "Requirements preview" },
  { step: 3, label: "Review & create" },
];

function getTypeIcon(slug: string) {
  if (slug.includes("scholarship") || slug.includes("fellowship")) {
    return Award;
  }
  if (slug.includes("university") || slug.includes("admission")) {
    return GraduationCap;
  }
  return SlidersHorizontal;
}

function formatDocumentType(docType: string): string {
  return docType
    .replace(/_/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

/**
 * Guided 3-step Electric Porcelain application creation experience.
 *
 * Respects actual backend API sequencing:
 *   1. Choose application title and catalog type (`public.application_types`).
 *   2. Preview active starter templates (honestly labeled when unverified)
 *      and understand guideline upload / extraction available inside the workspace.
 *   3. Review and insert `public.applications` (`status: 'draft'`), preventing
 *      duplicate submissions, then route into the Smart Document Checklist.
 */
export function CreateApplicationFlow({
  open,
  onClose,
  applicationTypes,
  starterTemplates,
  researchContext = null,
  onCreated,
}: CreateApplicationFlowProps) {
  const [step, setStep] = React.useState<CreationStep>(1);
  const [title, setTitle] = React.useState("");
  const [selectedTypeId, setSelectedTypeId] = React.useState(
    applicationTypes[0]?.id ?? "",
  );
  const [stepError, setStepError] = React.useState<string | null>(null);
  const [submitError, setSubmitError] = React.useState<string | null>(null);
  const [submitStage, setSubmitStage] = React.useState<
    "idle" | "creating" | "importing"
  >("idle");
  const [importError, setImportError] = React.useState<string | null>(null);
  const [createdPendingImport, setCreatedPendingImport] =
    React.useState<ApplicationSummary | null>(null);
  const [submitting, setSubmitting] = React.useState(false);

  const inFlightRef = React.useRef(false);
  const titleInputRef = React.useRef<HTMLInputElement>(null);

  // Sync suggested title & closest matching application type when opening from research.
  const trackedResearchKey = open
    ? `open:${researchContext?.researchJobId ?? "blank"}`
    : "closed";
  const [prevResearchKey, setPrevResearchKey] =
    React.useState(trackedResearchKey);
  if (trackedResearchKey !== prevResearchKey) {
    setPrevResearchKey(trackedResearchKey);
    setCreatedPendingImport(null);
    setImportError(null);
    setSubmitError(null);
    setSubmitStage("idle");
    if (open && researchContext) {
      setTitle(researchContext.suggestedTitle);
      const exactMatch = applicationTypes.find(
        (t) => t.slug === researchContext.categorySlug,
      );
      const customFallback = applicationTypes.find(
        (t) => t.slug === "custom-guideline-check",
      );
      const chosen = exactMatch ?? customFallback ?? applicationTypes[0];
      if (chosen) {
        setSelectedTypeId(chosen.id);
      }
      setStep(1);
    } else if (open && !researchContext) {
      setTitle("");
      if (applicationTypes[0]) {
        setSelectedTypeId(applicationTypes[0].id);
      }
      setStep(1);
    } else if (!open) {
      setStep(1);
    }
  }

  const effectiveSelectedTypeId =
    selectedTypeId || applicationTypes[0]?.id || "";

  React.useEffect(() => {
    if (!open) {
      return;
    }
    const timer = window.setTimeout(() => {
      if (step === 1) {
        titleInputRef.current?.focus();
      }
    }, 60);
    return () => window.clearTimeout(timer);
  }, [open, step]);

  React.useEffect(() => {
    if (!open) {
      return;
    }
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape" && !submitting) {
        onClose();
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, submitting, onClose]);

  if (!open) {
    return null;
  }

  const selectedType =
    applicationTypes.find((t) => t.id === effectiveSelectedTypeId) ?? null;
  const matchingTemplates = selectedType
    ? starterTemplates.filter((t) => t.application_type_id === selectedType.id)
    : [];

  function handleNextFromStep1() {
    const result = validateApplicationDraft({
      title,
      applicationTypeId: effectiveSelectedTypeId,
    });
    if (!result.valid) {
      setStepError(result.error);
      return;
    }
    setStepError(null);
    setSubmitError(null);
    setStep(2);
  }

  async function runImportAndFinish(created: ApplicationSummary) {
    if (!researchContext) {
      setTitle("");
      setStep(1);
      onCreated(created);
      return;
    }

    setSubmitStage("importing");
    setImportError(null);
    const outcome = await importResearchIntoNewApplication({
      jobId: researchContext.researchJobId,
      applicationId: created.id,
      promoteFn: promoteResearchToApplication,
    });

    if (!outcome.ok) {
      setCreatedPendingImport(created);
      setImportError(outcome.errorMessage);
      return;
    }

    const updatedCreated: ApplicationSummary = {
      ...created,
      confirmed_requirement_count: created.confirmed_requirement_count,
    };
    setCreatedPendingImport(null);
    setImportError(null);
    setTitle("");
    setStep(1);
    onCreated(updatedCreated, {
      fromResearch: true,
      importedCount: outcome.importedCount,
    });
  }

  async function handleCreateSubmit() {
    if (inFlightRef.current) {
      return;
    }

    // Retry path: reuse the already-created application (never create duplicates).
    if (createdPendingImport) {
      inFlightRef.current = true;
      setSubmitting(true);
      setSubmitError(null);
      try {
        await runImportAndFinish(createdPendingImport);
      } finally {
        inFlightRef.current = false;
        setSubmitting(false);
        setSubmitStage("idle");
      }
      return;
    }

    const result = validateApplicationDraft({
      title,
      applicationTypeId: effectiveSelectedTypeId,
    });
    if (!result.valid) {
      setSubmitError(result.error);
      setStep(1);
      return;
    }

    inFlightRef.current = true;
    setSubmitting(true);
    setSubmitStage("creating");
    setSubmitError(null);
    setImportError(null);

    try {
      const supabase = createClient();
      const { data, error } = await supabase
        .from("applications")
        .insert({
          title: result.trimmedTitle,
          application_type_id: effectiveSelectedTypeId,
          status: "draft",
        })
        .select("id, application_type_id, title, status, created_at, updated_at")
        .single();

      if (error || !data) {
        setSubmitError(
          "Unable to create this application. Verify your session is active and try again.",
        );
        return;
      }

      const created: ApplicationSummary = {
        ...(data as Omit<ApplicationSummary, "application_type_name">),
        application_type_name: selectedType?.name ?? null,
        document_count: 0,
        confirmed_requirement_count: 0,
        starter_template_count: matchingTemplates.length,
        latest_readiness_score: null,
        latest_overall_readiness: null,
        open_issue_count: null,
      };

      await runImportAndFinish(created);
    } catch {
      setSubmitError(
        "A network error occurred while creating your application. Please try again.",
      );
    } finally {
      inFlightRef.current = false;
      setSubmitting(false);
      setSubmitStage("idle");
    }
  }

  function handleSafeClose() {
    if (submitting) return;
    if (createdPendingImport) {
      const created = createdPendingImport;
      setCreatedPendingImport(null);
      setImportError(null);
      setTitle("");
      setStep(1);
      onCreated(created, { fromResearch: true, importedCount: 0 });
      return;
    }
    onClose();
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink/50 p-4 backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !submitting) {
          handleSafeClose();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="create-app-title"
        className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-rule-strong bg-card shadow-[var(--shadow-sheet)]"
      >
        {/* Modal Header */}
        <div className="flex items-start justify-between gap-4 border-b border-rule px-6 py-4">
          <div className="space-y-0.5">
            <h2
              id="create-app-title"
              className="text-lg font-bold tracking-tight text-ink"
            >
              Create a new{" "}
              <span className="font-serif text-[1.1em] font-normal italic text-electric">
                application
              </span>
            </h2>
            <p className="text-xs text-ink-muted">
              Set up your workspace in three quick steps, then confirm rules
              inside the Smart Document Checklist.
            </p>
          </div>
          <button
            type="button"
            onClick={handleSafeClose}
            disabled={submitting}
            aria-label="Close application creation dialog"
            className="grid size-8 shrink-0 place-items-center rounded-lg border border-rule text-ink-muted ss-transition hover:border-ink hover:text-ink disabled:opacity-50"
          >
            <X className="size-4" aria-hidden="true" />
          </button>
        </div>

        {/* Stepper Indicator */}
        <div
          aria-label="Creation steps"
          className="grid grid-cols-3 border-b border-rule bg-porcelain-subtle px-6 py-3"
        >
          {STEP_META.map((item) => {
            const isCurrent = step === item.step;
            const isCompleted = step > item.step;
            return (
              <div
                key={item.step}
                className={cn(
                  "flex items-center gap-2 text-xs font-medium",
                  isCurrent
                    ? "text-electric"
                    : isCompleted
                      ? "text-success"
                      : "text-ink-subtle",
                )}
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    "grid size-5 shrink-0 place-items-center rounded-full font-mono text-[10px] font-semibold",
                    isCurrent
                      ? "bg-electric text-white"
                      : isCompleted
                        ? "bg-success-bg text-success border border-success-border"
                        : "bg-porcelain-recessed text-ink-subtle border border-rule",
                  )}
                >
                  {isCompleted ? <Check className="size-3" /> : item.step}
                </span>
                <span className="hidden truncate sm:inline">{item.label}</span>
              </div>
            );
          })}
        </div>

        {/* Step Body */}
        <div className="flex-1 overflow-y-auto px-6 py-5">
          {researchContext && applicationTypes.length > 0 ? (
            <div className="mb-4 rounded-xl border border-electric-tint bg-electric-wash px-3.5 py-2.5 text-xs text-ink">
              <strong className="font-semibold">
                Linked to your research:
              </strong>{" "}
              Creating this workspace will automatically import{" "}
              <strong>{researchContext.eligibleRequirementCount}</strong>{" "}
              researched requirement
              {researchContext.eligibleRequirementCount === 1 ? "" : "s"} as
              proposed drafts for review. Existing verification statuses and
              source evidence are preserved.
            </div>
          ) : null}

          {applicationTypes.length === 0 ? (
            <div className="flex items-start gap-3 rounded-xl border border-warning-border bg-warning-bg p-4 text-xs text-ink">
              <AlertCircle
                className="mt-0.5 size-4 shrink-0 text-warning"
                aria-hidden="true"
              />
              <div className="space-y-1">
                <p className="font-semibold text-warning">
                  Application catalog is not seeded yet
                </p>
                <p className="leading-relaxed text-ink-muted">
                  Creating an application requires at least one active entry in{" "}
                  <code className="font-mono text-[11px] text-ink">
                    public.application_types
                  </code>
                  . Once the backend catalog seed is applied, types will appear
                  here automatically.
                </p>
              </div>
            </div>
          ) : step === 1 ? (
            <div className="space-y-5 motion-safe:animate-in motion-safe:fade-in-0 motion-safe:duration-150">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="create-app-name"
                    className="text-sm font-semibold text-ink"
                  >
                    Application name
                  </label>
                  <span className="font-mono text-[11px] text-ink-subtle tabular-nums">
                    {title.trim().length}/200
                  </span>
                </div>
                <input
                  ref={titleInputRef}
                  id="create-app-name"
                  type="text"
                  maxLength={200}
                  value={title}
                  onChange={(e) => {
                    setTitle(e.target.value);
                    if (stepError) {
                      setStepError(null);
                    }
                  }}
                  placeholder="e.g. Fall 2027 Graduate Admission"
                  className="h-10 w-full rounded-lg border border-rule-strong bg-card px-3 text-sm text-ink placeholder:text-ink-subtle outline-none focus:border-electric focus:ring-3 focus:ring-electric-tint"
                />
                <p className="text-xs text-ink-subtle">
                  Choose a name that helps you recognize this packet on your
                  dashboard.
                </p>
              </div>

              <fieldset className="space-y-2.5">
                <legend className="text-sm font-semibold text-ink">
                  Application type
                </legend>
                <div className="grid gap-2.5">
                  {applicationTypes.map((type) => {
                    const Icon = getTypeIcon(type.slug);
                    const isSelected = type.id === effectiveSelectedTypeId;
                    const count = starterTemplates.filter(
                      (t) => t.application_type_id === type.id,
                    ).length;

                    return (
                      <label
                        key={type.id}
                        className={cn(
                          "flex cursor-pointer items-start gap-3 rounded-xl border p-4 ss-transition",
                          isSelected
                            ? "border-electric bg-electric-wash/60 ring-2 ring-electric-tint"
                            : "border-rule bg-card hover:border-rule-strong hover:bg-porcelain-subtle",
                        )}
                      >
                        <input
                          type="radio"
                          name="application-type"
                          value={type.id}
                          checked={isSelected}
                          onChange={() => setSelectedTypeId(type.id)}
                          className="sr-only"
                        />
                        <span
                          aria-hidden="true"
                          className={cn(
                            "mt-0.5 grid size-9 shrink-0 place-items-center rounded-lg border",
                            isSelected
                              ? "border-electric bg-electric text-white"
                              : "border-rule bg-porcelain text-ink-muted",
                          )}
                        >
                          <Icon className="size-4" />
                        </span>
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-sm font-semibold text-ink">
                              {type.name}
                            </span>
                            <StatusPill
                              tone={count > 0 ? "warn" : "neutral"}
                              className={count > 0 ? "border-dashed" : undefined}
                            >
                              {count > 0
                                ? `${count} starter template${count === 1 ? "" : "s"}`
                                : "Custom guidelines"}
                            </StatusPill>
                          </div>
                          {type.description ? (
                            <p className="text-xs leading-relaxed text-ink-muted">
                              {type.description}
                            </p>
                          ) : null}
                        </div>
                      </label>
                    );
                  })}
                </div>
              </fieldset>

              {stepError ? (
                <ErrorStateBanner
                  title="Check application details"
                  message={stepError}
                />
              ) : null}
            </div>
          ) : step === 2 ? (
            <div className="space-y-4 motion-safe:animate-in motion-safe:fade-in-0 motion-safe:duration-150">
              <div className="space-y-1">
                <h3 className="text-sm font-bold text-ink">
                  Requirement preparation for {selectedType?.name}
                </h3>
                <p className="text-xs leading-relaxed text-ink-muted">
                  Starter templates are provided as baseline guidance only.
                  Official program rules should always be confirmed inside your
                  workspace before running readiness checks.
                </p>
              </div>

              {matchingTemplates.length > 0 ? (
                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-[10.5px] uppercase tracking-[0.06em] text-warning">
                      Catalog templates ({matchingTemplates.length})
                    </span>
                    <StatusPill tone="warn" className="border-dashed">
                      starter_unverified guidance
                    </StatusPill>
                  </div>
                  <div className="space-y-2">
                    {matchingTemplates.map((tpl) => {
                      const isVerified = Boolean(tpl.source_verified_at);
                      return (
                        <div
                          key={tpl.id}
                          className={cn(
                            "rounded-xl border p-3.5 text-xs",
                            isVerified
                              ? "border-success-border bg-card"
                              : "border-dashed border-warning-border bg-warning-bg/35",
                          )}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-semibold text-ink">
                              {tpl.title}
                            </span>
                            <StatusPill
                              tone={isVerified ? "ok" : "warn"}
                              className={
                                isVerified ? undefined : "border-dashed"
                              }
                            >
                              {isVerified
                                ? "Verified source"
                                : "Starter guidance"}
                            </StatusPill>
                          </div>
                          {tpl.description ? (
                            <p className="mt-1 leading-relaxed text-ink-muted">
                              {tpl.description}
                            </p>
                          ) : null}
                          <p className="mt-1.5 font-mono text-[10.5px] text-ink-subtle">
                            Document type:{" "}
                            {formatDocumentType(tpl.required_document_type)}
                          </p>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ) : (
                <div className="flex items-start gap-3 rounded-xl border border-rule bg-porcelain p-4 text-xs">
                  <BookOpen
                    className="mt-0.5 size-4 shrink-0 text-electric"
                    aria-hidden="true"
                  />
                  <div className="space-y-1">
                    <p className="font-semibold text-ink">
                      Starts with a clean checklist
                    </p>
                    <p className="leading-relaxed text-ink-muted">
                      This type does not ship with pre-baked starter templates.
                      After creating your workspace, open the Requirements tab
                      to extract rules from official guideline text or PDFs and
                      confirm each one explicitly.
                    </p>
                  </div>
                </div>
              )}

              <div className="flex items-start gap-3 rounded-xl border border-electric-tint bg-electric-wash/60 p-4 text-xs">
                <Upload
                  className="mt-0.5 size-4 shrink-0 text-electric"
                  aria-hidden="true"
                />
                <div className="space-y-1">
                  <p className="font-semibold text-ink">
                    Next inside your workspace
                  </p>
                  <p className="leading-relaxed text-ink-muted">
                    Upload official application guidelines (PDF) or paste text
                    in <strong className="text-ink">Requirements</strong> to
                    extract draft rules as{" "}
                    <code className="font-mono text-[11px]">ai_proposed</code>.
                    You decide what to confirm before readiness scoring runs.
                  </p>
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-4 motion-safe:animate-in motion-safe:fade-in-0 motion-safe:duration-150">
              <div className="rounded-xl border border-rule-strong bg-porcelain-subtle p-4 space-y-3">
                <div className="flex items-center gap-2 text-xs font-semibold text-ink">
                  <FileText
                    className="size-4 text-electric"
                    aria-hidden="true"
                  />
                  <span>Review your new application workspace</span>
                </div>
                <dl className="grid gap-3 border-t border-rule pt-3 text-xs sm:grid-cols-2">
                  <div>
                    <dt className="font-mono text-[10px] uppercase tracking-[0.05em] text-ink-subtle">
                      Application name
                    </dt>
                    <dd className="mt-0.5 text-sm font-semibold text-ink">
                      {title.trim()}
                    </dd>
                  </div>
                  <div>
                    <dt className="font-mono text-[10px] uppercase tracking-[0.05em] text-ink-subtle">
                      Application type
                    </dt>
                    <dd className="mt-0.5 text-sm font-semibold text-ink">
                      {selectedType?.name}
                    </dd>
                  </div>
                  <div>
                    <dt className="font-mono text-[10px] uppercase tracking-[0.05em] text-ink-subtle">
                      Initial status
                    </dt>
                    <dd className="mt-1">
                      <StatusPill tone="neutral">Draft</StatusPill>
                    </dd>
                  </div>
                  <div>
                    <dt className="font-mono text-[10px] uppercase tracking-[0.05em] text-ink-subtle">
                      Starter templates available
                    </dt>
                    <dd className="mt-0.5 font-mono text-xs text-ink">
                      {matchingTemplates.length === 0
                        ? "None (custom guidelines)"
                        : `${matchingTemplates.length} template${matchingTemplates.length === 1 ? "" : "s"} (verify official rules)`}
                    </dd>
                  </div>
                </dl>
              </div>

              <div className="flex items-start gap-2.5 rounded-xl border border-rule bg-card p-3.5 text-xs text-ink-muted">
                <ShieldCheck
                  className="mt-0.5 size-4 shrink-0 text-electric"
                  aria-hidden="true"
                />
                <p className="leading-relaxed">
                  Your workspace and uploaded documents remain private to your
                  authenticated account. No readiness score is assigned until
                  you run analysis on confirmed requirements.
                </p>
              </div>

              {submitError ? (
                <ErrorStateBanner
                  title="Could not create application"
                  message={submitError}
                  onRetry={() => void handleCreateSubmit()}
                />
              ) : null}

              {importError && createdPendingImport ? (
                <div className="space-y-2">
                  <ErrorStateBanner
                    title="Workspace created — requirement import failed"
                    message={importError}
                    onRetry={() => void handleCreateSubmit()}
                  />
                  <div className="flex justify-end">
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => {
                        const created = createdPendingImport;
                        setCreatedPendingImport(null);
                        setImportError(null);
                        setTitle("");
                        setStep(1);
                        onCreated(created, { fromResearch: true, importedCount: 0 });
                      }}
                      className="text-xs font-medium text-electric hover:underline"
                    >
                      Open workspace anyway →
                    </button>
                  </div>
                </div>
              ) : null}
            </div>
          )}
        </div>

        {/* Footer Controls */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-rule bg-porcelain-subtle px-6 py-3.5">
          <div>
            {step > 1 ? (
              <button
                type="button"
                disabled={submitting}
                onClick={() => {
                  setSubmitError(null);
                  setStep((prev) => (prev === 3 ? 2 : 1));
                }}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-rule-strong bg-card px-3 text-xs font-semibold text-ink ss-transition hover:border-ink disabled:opacity-50"
              >
                <ArrowLeft className="size-3.5" aria-hidden="true" />
                Back
              </button>
            ) : (
              <button
                type="button"
                disabled={submitting}
                onClick={onClose}
                className="inline-flex h-9 items-center rounded-lg px-3 text-xs font-medium text-ink-muted ss-transition hover:bg-porcelain-recessed hover:text-ink"
              >
                Cancel
              </button>
            )}
          </div>

          {applicationTypes.length > 0 ? (
            step === 1 ? (
              <button
                type="button"
                onClick={handleNextFromStep1}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-electric px-4 text-xs font-semibold text-white ss-transition hover:bg-electric-hover"
              >
                Continue
                <ArrowRight className="size-3.5" aria-hidden="true" />
              </button>
            ) : step === 2 ? (
              <button
                type="button"
                onClick={() => setStep(3)}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-electric px-4 text-xs font-semibold text-white ss-transition hover:bg-electric-hover"
              >
                Review &amp; continue
                <ArrowRight className="size-3.5" aria-hidden="true" />
              </button>
            ) : (
              <button
                type="button"
                disabled={submitting}
                onClick={() => void handleCreateSubmit()}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-electric px-4 text-xs font-semibold text-white ss-transition hover:bg-electric-hover disabled:cursor-not-allowed disabled:opacity-60"
              >
                {submitting ? (
                  <>
                    <Loader2
                      className="size-3.5 animate-spin"
                      aria-hidden="true"
                    />
                    {submitStage === "importing"
                      ? "Importing requirements..."
                      : "Creating workspace..."}
                  </>
                ) : createdPendingImport ? (
                  <>
                    Retry requirement import
                    <ArrowRight className="size-3.5" aria-hidden="true" />
                  </>
                ) : researchContext ? (
                  <>
                    Create &amp; import requirements
                    <ArrowRight className="size-3.5" aria-hidden="true" />
                  </>
                ) : (
                  <>
                    Create &amp; open checklist
                    <ArrowRight className="size-3.5" aria-hidden="true" />
                  </>
                )}
              </button>
            )
          ) : null}
        </div>
      </div>
    </div>
  );
}
