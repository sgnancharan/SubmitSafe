"use client";

import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Globe,
  History,
  Loader2,
  RefreshCw,
} from "lucide-react";
import * as React from "react";
import { cn } from "cn";
import { ApplicationIntakeChat } from "@/components/research/application-intake-chat";
import { DocumentAcquisitionCard } from "@/components/research/document-acquisition-card";
import { RequirementUploadDrawer } from "@/components/research/requirement-upload-drawer";
import { createClient } from "@/lib/supabase/client";
import {
  advanceSessionFence,
  createSessionFenceState,
  isAbortError,
  isRequestForActiveSession,
  shouldResetOnAuthStateChange,
} from "@/lib/supabase/session-isolation";
import {
  fetchIntakeConversations,
  fetchResearchHistory,
  fetchResearchJob,
  runResearchStep,
  startResearchJob,
  updateResearchRequirementTracking,
} from "@/lib/research/client";
import {
  computeResearchReadiness,
  type CreateApplicationFromResearchContext,
  deriveSourceVerificationBadge,
  formatFriendlyHistoryTitle,
  formatFriendlySourceKind,
  formatUserFriendlyResearchStatus,
  groupRequirementsByScope,
  runResearchWorkflow,
  scopeLabel,
  selectPrimaryResearchSources,
} from "@/lib/research/readiness";
import type {
  IntakeConversationDto,
  RequirementScope,
  ResearchBundleResponse,
  ResearchJobDto,
  ResearchSourceDto,
  UserTrackingStatus,
} from "@/lib/research/types";
import { isSafeExternalHttpsUrl } from "@/lib/workspace/security-guards";

const MAX_AUTO_STEPS = 8;

function safeSourceHref(raw: string | null | undefined): string | null {
  if (!raw) return null;
  if (isSafeExternalHttpsUrl(raw)) return raw;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "http:" ? parsed.toString() : null;
  } catch {
    return null;
  }
}

interface ResearchWorkspacePanelProps {
  userId?: string;
  applications?: Array<{ id: string; title: string }>;
  onCreateApplicationClick?: (
    context?: CreateApplicationFromResearchContext,
  ) => void;
}

export function ResearchWorkspacePanel({
  userId,
  applications = [],
  onCreateApplicationClick,
}: ResearchWorkspacePanelProps) {
  const [conversation, setConversation] =
    React.useState<IntakeConversationDto | null>(null);
  const [bundle, setBundle] = React.useState<ResearchBundleResponse | null>(
    null,
  );
  const [history, setHistory] = React.useState<ResearchJobDto[]>([]);
  const [missingProviders, setMissingProviders] = React.useState<string[]>([]);
  const [backendUnavailable, setBackendUnavailable] = React.useState<
    string | null
  >(null);
  const [startingResearch, setStartingResearch] = React.useState(false);
  const [runningSteps, setRunningSteps] = React.useState(false);
  const [updatingReqId, setUpdatingReqId] = React.useState<string | null>(null);
  const [uploadTargetReqId, setUploadTargetReqId] = React.useState<
    string | null
  >(null);
  const [showAllSources, setShowAllSources] = React.useState(false);
  const [researchSuccess, setResearchSuccess] = React.useState<string | null>(
    null,
  );
  const [researchStartedConvId, setResearchStartedConvId] = React.useState<
    string | null
  >(null);
  const [error, setError] = React.useState<string | null>(null);
  const [sessionEpoch, setSessionEpoch] = React.useState(1);
  const researchInFlightRef = React.useRef(false);
  const sessionFenceRef = React.useRef(
    createSessionFenceState(userId ?? null, 1),
  );
  const activeControllersRef = React.useRef<Set<AbortController>>(new Set());

  const abortInFlight = React.useCallback(() => {
    for (const controller of activeControllersRef.current) {
      controller.abort();
    }
    activeControllersRef.current.clear();
  }, []);

  const createRequestController = React.useCallback(() => {
    const controller = new AbortController();
    activeControllersRef.current.add(controller);
    return controller;
  }, []);

  const releaseRequestController = React.useCallback(
    (controller: AbortController) => {
      activeControllersRef.current.delete(controller);
    },
    [],
  );

  const resetAllAccountState = React.useCallback(
    (nextUserId: string | null) => {
      abortInFlight();
      sessionFenceRef.current = advanceSessionFence(
        sessionFenceRef.current,
        nextUserId,
      );
      setSessionEpoch(sessionFenceRef.current.epoch);
      researchInFlightRef.current = false;
      setConversation(null);
      setBundle(null);
      setHistory([]);
      setResearchStartedConvId(null);
      setResearchSuccess(null);
      setError(null);
      setUploadTargetReqId(null);
      setShowAllSources(false);
      setStartingResearch(false);
      setRunningSteps(false);
      setUpdatingReqId(null);
      setBackendUnavailable(null);
    },
    [abortInFlight],
  );

  React.useEffect(() => {
    let cancelled = false;
    const activeUserId = userId ?? null;
    if (sessionFenceRef.current.activeUserId !== activeUserId) {
      sessionFenceRef.current = advanceSessionFence(
        sessionFenceRef.current,
        activeUserId,
      );
    }
    const requestEpoch = sessionFenceRef.current.epoch;
    const controller = createRequestController();
    const requestOptions = {
      signal: controller.signal,
      expectedUserId: activeUserId ?? undefined,
    };

    const isCurrent = () =>
      !cancelled &&
      isRequestForActiveSession(
        sessionFenceRef.current,
        activeUserId,
        requestEpoch,
      );

    async function bootstrap() {
      try {
        const [convs, research] = await Promise.all([
          fetchIntakeConversations(requestOptions),
          fetchResearchHistory(requestOptions),
        ]);
        if (!isCurrent()) return;
        setMissingProviders(research.missingProviders);
        setHistory(research.jobs);
        if (convs[0]) setConversation(convs[0]);
        // Restore the latest research job matching the active conversation (never restarts on refresh).
        const matchedJob = convs[0]
          ? research.jobs.find((j) => j.conversation_id === convs[0].id) ??
            research.jobs[0]
          : research.jobs[0];
        if (matchedJob) {
          const latest = await fetchResearchJob(matchedJob.id, requestOptions);
          if (!isCurrent()) return;
          setBundle(latest);
        }
      } catch (err) {
        if (!isCurrent() || isAbortError(err)) return;
        setBackendUnavailable(
          err instanceof Error
            ? err.message
            : "Research endpoints are not yet deployed.",
        );
      }
    }
    void bootstrap();
    return () => {
      cancelled = true;
      controller.abort();
      releaseRequestController(controller);
    };
  }, [createRequestController, releaseRequestController, userId]);

  React.useEffect(() => {
    const supabase = createClient();
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      const nextUserId = session?.user?.id ?? null;
      if (
        shouldResetOnAuthStateChange({
          event,
          activeUserId: sessionFenceRef.current.activeUserId,
          nextUserId,
        })
      ) {
        resetAllAccountState(nextUserId);
      }
    });

    return () => {
      subscription.unsubscribe();
    };
  }, [resetAllAccountState]);

  const continueJob = React.useCallback(
    async (jobId: string) => {
      const requestUserId = sessionFenceRef.current.activeUserId;
      const requestEpoch = sessionFenceRef.current.epoch;
      const controller = createRequestController();
      const requestOptions = {
        signal: controller.signal,
        expectedUserId: requestUserId ?? undefined,
      };
      const isCurrent = () =>
        isRequestForActiveSession(
          sessionFenceRef.current,
          requestUserId,
          requestEpoch,
        );

      setRunningSteps(true);
      try {
        for (let i = 0; i < MAX_AUTO_STEPS; i += 1) {
          const { status, bundle: nextBundle } = await runResearchStep(
            jobId,
            requestOptions,
          );
          if (!isCurrent()) return;
          setBundle(nextBundle);
          if (status !== 202 || nextBundle.completed) {
            break;
          }
        }
        const updated = await fetchResearchHistory(requestOptions);
        if (!isCurrent()) return;
        setHistory(updated.jobs);
      } catch (err) {
        if (!isCurrent() || isAbortError(err)) return;
        setError(
          err instanceof Error
            ? err.message
            : "Research step failed. You can retry safely.",
        );
      } finally {
        if (isCurrent()) {
          setRunningSteps(false);
        }
        releaseRequestController(controller);
      }
    },
    [createRequestController, releaseRequestController],
  );

  async function handleStartResearch(conv: IntakeConversationDto) {
    if (researchInFlightRef.current || startingResearch || runningSteps) {
      return;
    }
    const requestUserId = sessionFenceRef.current.activeUserId;
    const requestEpoch = sessionFenceRef.current.epoch;
    const controller = createRequestController();
    const requestOptions = {
      signal: controller.signal,
      expectedUserId: requestUserId ?? undefined,
    };
    const isCurrent = () =>
      isRequestForActiveSession(
        sessionFenceRef.current,
        requestUserId,
        requestEpoch,
      );

    researchInFlightRef.current = true;
    setResearchStartedConvId(conv.id);
    setError(null);
    setResearchSuccess(null);
    setStartingResearch(true);
    try {
      const outcome = await runResearchWorkflow({
        conversationId: conv.id,
        startResearchFn: (params) => startResearchJob(params, requestOptions),
        stepResearchFn: (stepJobId) =>
          runResearchStep(stepJobId, requestOptions),
        maxSteps: MAX_AUTO_STEPS,
        onBundle: (nextBundle) => {
          if (isCurrent()) {
            setBundle(nextBundle);
          }
        },
      });

      if (!isCurrent()) return;

      if (!outcome.ok) {
        setResearchStartedConvId(null);
        setError(outcome.errorMessage);
        return;
      }

      const updated = await fetchResearchHistory(requestOptions).catch(
        () => null,
      );
      if (!isCurrent()) return;
      if (updated) {
        setHistory(updated.jobs);
      }

      setResearchSuccess(
        outcome.requirementsFound > 0
          ? `Research complete — found ${outcome.requirementsFound} requirement${outcome.requirementsFound === 1 ? "" : "s"} below.`
          : "Research complete — review the sources and status below.",
      );
    } catch (err) {
      if (!isCurrent() || isAbortError(err)) return;
      setResearchStartedConvId(null);
      setError(
        err instanceof Error
          ? err.message
          : "Research could not complete. Please try again.",
      );
    } finally {
      if (isCurrent()) {
        researchInFlightRef.current = false;
        setStartingResearch(false);
      }
      releaseRequestController(controller);
    }
  }

  async function handleUpdateTracking(
    requirementId: string,
    status: UserTrackingStatus,
  ) {
    const requestUserId = sessionFenceRef.current.activeUserId;
    const requestEpoch = sessionFenceRef.current.epoch;
    const controller = createRequestController();
    const isCurrent = () =>
      isRequestForActiveSession(
        sessionFenceRef.current,
        requestUserId,
        requestEpoch,
      );

    setUpdatingReqId(requirementId);
    setError(null);
    try {
      const updated = await updateResearchRequirementTracking(
        {
          requirementId,
          userTrackingStatus: status,
        },
        {
          signal: controller.signal,
          expectedUserId: requestUserId ?? undefined,
        },
      );
      if (!isCurrent()) return;
      setBundle((prev) =>
        prev
          ? {
              ...prev,
              requirements: prev.requirements.map((r) =>
                r.id === updated.id ? updated : r,
              ),
            }
          : prev,
      );
    } catch (err) {
      if (!isCurrent() || isAbortError(err)) return;
      setError(
        err instanceof Error ? err.message : "Could not update item status.",
      );
    } finally {
      if (isCurrent()) {
        setUpdatingReqId(null);
      }
      releaseRequestController(controller);
    }
  }

  async function handleSelectHistoryJob(jobId: string) {
    const requestUserId = sessionFenceRef.current.activeUserId;
    const requestEpoch = sessionFenceRef.current.epoch;
    const controller = createRequestController();
    const isCurrent = () =>
      isRequestForActiveSession(
        sessionFenceRef.current,
        requestUserId,
        requestEpoch,
      );

    setShowAllSources(false);
    setUploadTargetReqId(null);
    setError(null);
    try {
      const selected = await fetchResearchJob(jobId, {
        signal: controller.signal,
        expectedUserId: requestUserId ?? undefined,
      });
      if (!isCurrent()) return;
      setBundle(selected);
    } catch (err) {
      if (!isCurrent() || isAbortError(err)) return;
      setError(
        err instanceof Error
          ? err.message
          : "Unable to load selected research lookup.",
      );
    } finally {
      releaseRequestController(controller);
    }
  }

  const job = bundle?.job ?? null;
  const requirements = bundle?.requirements ?? [];
  const sources = bundle?.sources ?? [];
  const stats = computeResearchReadiness(requirements);
  const grouped = groupRequirementsByScope(requirements);

  const disabledReason = backendUnavailable
    ? "Deploy the intake-chat / research functions and migration 0012 to run live research."
    : missingProviders.length > 0
      ? `Waiting for server secrets: ${missingProviders.join(", ")}`
      : null;

  const latestJobForConversation = conversation
    ? (job && job.conversation_id === conversation.id
        ? job
        : history.find((item) => item.conversation_id === conversation.id) ??
          null)
    : null;
  const completedRequirementsCount =
    latestJobForConversation &&
    job &&
    job.id === latestJobForConversation.id
      ? requirements.length
      : null;
  const activeConvError =
    error || latestJobForConversation?.error_message || null;

  const summaryMeta = job
    ? (() => {
        const friendlyStatus = formatUserFriendlyResearchStatus(job.status);
        const appSummary = job.application_summary ?? {};
        const officialPortalHref = safeSourceHref(
          appSummary.officialApplicationUrl,
        );
        const statusBadgeClasses = {
          ok: "border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200",
          warn: "border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-200",
          bad: "border-destructive/30 bg-destructive/10 text-destructive",
          info: "border-primary/30 bg-primary/10 text-primary",
        }[friendlyStatus.tone];
        const hasAttentionItems =
          Boolean(appSummary.outdatedWarning) ||
          stats.conflictingCount > 0 ||
          stats.unverifiedCount > 0;
        return {
          friendlyStatus,
          appSummary,
          officialPortalHref,
          statusBadgeClasses,
          hasAttentionItems,
        };
      })()
    : null;

  const { primary: primarySources, remaining: remainingSources } =
    selectPrimaryResearchSources(sources, requirements, 3);

  const renderSourceItem = (src: ResearchSourceDto) => {
    const badge = deriveSourceVerificationBadge(src, requirements);
    const href = safeSourceHref(src.url);
    const badgeClass = {
      ok: "border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200",
      warn: "border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-200",
      bad: "border-destructive/30 bg-destructive/10 text-destructive",
      neutral: "border-rule bg-muted text-ink-muted",
    }[badge.tone];

    return (
      <li
        key={src.id}
        className="rounded-lg border border-rule bg-background p-3"
      >
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0 flex-1">
            {href ? (
              <a
                href={href}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
              >
                <span className="break-words">{src.title || src.domain}</span>
                <ExternalLink
                  className="h-3 w-3 shrink-0"
                  aria-hidden="true"
                />
              </a>
            ) : (
              <span className="font-medium text-ink">
                {src.title || src.domain}
              </span>
            )}
            <p className="mt-0.5 text-[11px] text-ink-muted">
              {formatFriendlySourceKind(src.source_kind)} · {src.domain}
              {src.last_updated_text
                ? ` · Updated ${src.last_updated_text}`
                : ""}
            </p>
          </div>
          <span
            className={cn(
              "shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-medium",
              badgeClass,
            )}
          >
            {badge.label}
          </span>
        </div>
      </li>
    );
  };

  return (
    <section
      aria-label="AI Application Research & Readiness"
      className="space-y-5"
    >
      {/* Prominent hero starting experience */}
      <div className="rounded-2xl border border-rule bg-card p-5 sm:p-6">
        <h1 className="text-2xl font-semibold tracking-tight text-ink sm:text-3xl">
          Let&apos;s get your application ready.
        </h1>
        <p className="mt-2 max-w-2xl text-sm text-ink-muted">
          Tell us what you&apos;re applying for. We&apos;ll research the
          requirements, verify them and guide you through every document you
          need.
        </p>

        {missingProviders.length > 0 ? (
          <div className="mt-4 flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-900 dark:text-amber-200">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>
              Live web research requires server-side Edge Function secrets:{" "}
              <strong className="font-mono">
                {missingProviders.join(", ")}
              </strong>
              . No placeholder or fabricated research results will be shown.
            </span>
          </div>
        ) : null}

        {backendUnavailable ? (
          <div className="mt-4 flex items-start gap-2 rounded-lg border border-rule bg-background px-3.5 py-2.5 text-xs text-ink-muted">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{backendUnavailable}</span>
          </div>
        ) : null}
      </div>

      {/* Primary AI Intake Chatbot */}
      <ApplicationIntakeChat
        key={`${userId ?? "anonymous"}:${sessionEpoch}`}
        expectedUserId={userId}
        sessionEpoch={sessionEpoch}
        conversation={conversation}
        onConversationChange={setConversation}
        onResetConversation={() => {
          setConversation(null);
          setResearchStartedConvId(null);
          setResearchSuccess(null);
          setError(null);
        }}
        onDetailsChanged={() => {
          setResearchStartedConvId(null);
          setResearchSuccess(null);
          setError(null);
        }}
        onStartResearch={handleStartResearch}
        startingResearch={startingResearch || runningSteps}
        researchActiveForConversation={Boolean(
          conversation && researchStartedConvId === conversation.id,
        )}
        latestJobForConversation={latestJobForConversation}
        completedRequirementsCount={completedRequirementsCount}
        researchErrorMessage={
          latestJobForConversation?.status === "failed" || error
            ? activeConvError
            : null
        }
        researchDisabledReason={disabledReason}
        researchSuccessMessage={researchSuccess}
      />

      {error ? (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3.5 py-2.5 text-xs text-destructive"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      ) : null}

      {/* Concise Application Research Summary */}
      {job && summaryMeta ? (
        <div className="rounded-xl border border-rule bg-card p-4 sm:p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0 flex-1 space-y-1">
                <h2 className="text-base font-semibold text-ink">
                  Application Summary
                </h2>
                <p className="text-xs leading-relaxed text-ink-muted">
                  {summaryMeta.friendlyStatus.isInProgress
                    ? summaryMeta.friendlyStatus.message
                    : summaryMeta.appSummary.eligibilitySummary?.trim() ||
                      summaryMeta.friendlyStatus.message}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <span
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium",
                    summaryMeta.statusBadgeClasses,
                  )}
                >
                  {summaryMeta.friendlyStatus.isInProgress ? (
                    <Loader2
                      className="h-3 w-3 animate-spin"
                      aria-hidden="true"
                    />
                  ) : null}
                  {summaryMeta.friendlyStatus.label}
                </span>
                {summaryMeta.friendlyStatus.isInProgress ? (
                  <button
                    type="button"
                    disabled={runningSteps}
                    onClick={() => void continueJob(job.id)}
                    className="inline-flex items-center gap-1 rounded-md border border-rule bg-background px-2.5 py-1 text-xs font-medium text-ink hover:bg-muted disabled:opacity-50"
                  >
                    {runningSteps ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <RefreshCw className="h-3.5 w-3.5" />
                    )}
                    Continue
                  </button>
                ) : null}
              </div>
            </div>

            {!summaryMeta.friendlyStatus.isInProgress &&
            summaryMeta.appSummary.overallNotes?.trim() ? (
              <p className="mt-2.5 text-xs leading-relaxed text-ink">
                {summaryMeta.appSummary.overallNotes.trim()}
              </p>
            ) : null}

            {/* Material warnings: conflicting, outdated, or unverified claims are NEVER hidden */}
            {summaryMeta.hasAttentionItems ? (
              <div
                role="status"
                className="mt-3.5 flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2.5 text-xs text-amber-900 dark:text-amber-200"
              >
                <AlertTriangle
                  className="mt-0.5 h-4 w-4 shrink-0"
                  aria-hidden="true"
                />
                <div className="space-y-0.5">
                  <p className="font-medium">
                    Some details need a quick double-check
                  </p>
                  <p className="text-[11px] leading-relaxed">
                    {[
                      stats.conflictingCount > 0
                        ? `${stats.conflictingCount} requirement${stats.conflictingCount === 1 ? " has" : "s have"} conflicting information`
                        : null,
                      summaryMeta.appSummary.outdatedWarning
                        ? "one or more sources may be outdated"
                        : null,
                      stats.unverifiedCount > 0
                        ? `${stats.unverifiedCount} item${stats.unverifiedCount === 1 ? " is" : "s are"} unverified or need human review`
                        : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                    . Verify directly on the linked official portal before
                    submitting.
                  </p>
                </div>
              </div>
            ) : null}

            {/* Key practical facts: deadline, fee, official portal */}
            {summaryMeta.appSummary.applicationDeadline ||
            summaryMeta.appSummary.applicationFee ||
            summaryMeta.officialPortalHref ? (
              <div className="mt-4 grid gap-2.5 text-xs sm:grid-cols-3">
                <div className="rounded-lg border border-rule bg-background p-3">
                  <p className="text-[11px] text-ink-muted">Deadline</p>
                  <p className="mt-0.5 font-medium text-ink">
                    {summaryMeta.appSummary.applicationDeadline ||
                      "Not confirmed"}
                  </p>
                </div>
                <div className="rounded-lg border border-rule bg-background p-3">
                  <p className="text-[11px] text-ink-muted">Application fee</p>
                  <p className="mt-0.5 font-medium text-ink">
                    {summaryMeta.appSummary.applicationFee || "Not confirmed"}
                  </p>
                </div>
                <div className="rounded-lg border border-rule bg-background p-3">
                  <p className="text-[11px] text-ink-muted">Official portal</p>
                  {summaryMeta.officialPortalHref ? (
                    <a
                      href={summaryMeta.officialPortalHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mt-0.5 inline-flex items-center gap-1 font-medium text-primary hover:underline"
                    >
                      Open official portal
                      <ExternalLink className="h-3 w-3" aria-hidden="true" />
                    </a>
                  ) : (
                    <p className="mt-0.5 font-medium text-ink">Not confirmed</p>
                  )}
                </div>
              </div>
            ) : null}

            {/* Concise, honest requirement counts */}
            {requirements.length > 0 ? (
              <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                {[
                  { label: "Required documents", value: stats.requiredTotal },
                  {
                    label: "Verified from sources",
                    value: stats.verifiedSourcesCount,
                  },
                  {
                    label: "Need attention",
                    value: stats.conflictingCount + stats.unverifiedCount,
                  },
                  {
                    label: "Still missing",
                    value: stats.missingCount,
                  },
                ].map((item) => (
                  <div
                    key={item.label}
                    className="rounded-lg border border-rule bg-background p-3"
                  >
                    <p className="text-[11px] text-ink-muted">{item.label}</p>
                    <p className="mt-0.5 text-lg font-semibold text-ink tabular-nums">
                      {item.value}
                    </p>
                  </div>
                ))}
              </div>
            ) : null}
        </div>
      ) : null}

      {/* Personalized Verified Document Checklist & Acquisition Guides */}
      {requirements.length > 0 ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-ink">
                Documents &amp; Application Steps
              </h2>
              <p className="text-xs text-ink-muted">
                Open any item for eligibility notes, issuing authority, and
                step-by-step instructions.
              </p>
            </div>
            {onCreateApplicationClick ? (
              <button
                type="button"
                onClick={() => {
                  if (job && !job.application_id) {
                    const eligibleCount = requirements.filter(
                      (r) => r.requirement_scope !== "not_applicable",
                    ).length;
                    const fallbackTitle =
                      conversation?.intake_context?.applicationName?.trim() ||
                      formatFriendlyHistoryTitle(
                        job.category_slug,
                        job.application_summary,
                      );
                    onCreateApplicationClick({
                      researchJobId: job.id,
                      suggestedTitle: fallbackTitle.slice(0, 200),
                      categorySlug: job.category_slug,
                      eligibleRequirementCount: eligibleCount,
                    });
                  } else {
                    onCreateApplicationClick();
                  }
                }}
                className="inline-flex items-center gap-1.5 rounded-md border border-rule bg-card px-3 py-1.5 text-xs font-medium text-ink hover:bg-muted"
              >
                Create workspace to upload &amp; verify
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            ) : null}
          </div>

          {(
            [
              "required_for_all",
              "conditional",
              "optional",
              "not_applicable",
            ] as RequirementScope[]
          ).map((scope) => {
            const list = grouped[scope];
            if (list.length === 0) return null;
            return (
              <div key={scope} className="space-y-2.5">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-muted">
                  {scopeLabel(scope)} ({list.length})
                </h3>
                {list.map((req) => (
                  <DocumentAcquisitionCard
                    key={req.id}
                    requirement={req}
                    updatingStatus={updatingReqId === req.id}
                    onUpdateTracking={handleUpdateTracking}
                    onUploadClick={() => setUploadTargetReqId(req.id)}
                  />
                ))}
              </div>
            );
          })}
        </div>
      ) : null}

      {/* Key Authoritative Sources (2–3 default, expandable for remaining) & Recent Lookups */}
      {sources.length > 0 || history.length > 1 ? (
        <div className="grid gap-4 lg:grid-cols-2">
            {sources.length > 0 ? (
              <div className="rounded-xl border border-rule bg-card p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="flex items-center gap-1.5 text-sm font-semibold text-ink">
                    <Globe className="h-4 w-4 text-primary" aria-hidden="true" />
                    Key Sources
                  </h3>
                  <span className="text-[11px] text-ink-muted">
                    Showing {showAllSources ? sources.length : primarySources.length} of{" "}
                    {sources.length}
                  </span>
                </div>
                <ul className="mt-3 space-y-2 text-xs">
                  {primarySources.map(renderSourceItem)}
                  {showAllSources ? remainingSources.map(renderSourceItem) : null}
                </ul>
                {remainingSources.length > 0 ? (
                  <button
                    type="button"
                    aria-expanded={showAllSources}
                    onClick={() => setShowAllSources((prev) => !prev)}
                    className="mt-3 inline-flex items-center gap-1.5 rounded-md border border-rule bg-background px-3 py-1.5 text-xs font-medium text-ink transition hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {showAllSources ? (
                      <>
                        Hide additional sources
                        <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                      </>
                    ) : (
                      <>
                        View all research sources ({sources.length})
                        <ChevronDown
                          className="h-3.5 w-3.5"
                          aria-hidden="true"
                        />
                      </>
                    )}
                  </button>
                ) : null}
              </div>
            ) : null}

            {history.length > 1 ? (
              <div className="rounded-xl border border-rule bg-card p-4">
                <h3 className="flex items-center gap-1.5 text-sm font-semibold text-ink">
                  <History
                    className="h-4 w-4 text-primary"
                    aria-hidden="true"
                  />
                  Recent Lookups
                </h3>
                <ul className="mt-3 space-y-2 text-xs">
                  {history.map((item) => {
                    const itemStatus = formatUserFriendlyResearchStatus(
                      item.status,
                    );
                    return (
                      <li key={item.id}>
                        <button
                          type="button"
                          onClick={() => {
                            void handleSelectHistoryJob(item.id);
                          }}
                          className="flex w-full items-center justify-between gap-2 rounded-lg border border-rule bg-background p-2.5 text-left transition hover:bg-muted"
                        >
                          <span className="truncate font-medium text-ink">
                            {formatFriendlyHistoryTitle(
                              item.category_slug,
                              item.application_summary,
                            )}
                          </span>
                          <span className="shrink-0 text-[10px] font-medium text-ink-muted">
                            {itemStatus.label}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ) : null}
        </div>
      ) : null}

      {uploadTargetReqId && job ? (
        (() => {
          const targetReq = requirements.find(
            (r) => r.id === uploadTargetReqId,
          );
          if (!targetReq) return null;
          return (
            <RequirementUploadDrawer
              key={`${job.id}:${targetReq.id}`}
              requirement={targetReq}
              jobId={job.id}
              linkedApplicationId={job.application_id}
              researchTitle={formatFriendlyHistoryTitle(
                job.category_slug,
                job.application_summary,
              )}
              applications={applications}
              onClose={() => setUploadTargetReqId(null)}
              onCreateApplicationClick={
                onCreateApplicationClick
                  ? () => {
                      if (!job.application_id) {
                        const eligibleCount = requirements.filter(
                          (r) => r.requirement_scope !== "not_applicable",
                        ).length;
                        const fallbackTitle =
                          conversation?.intake_context?.applicationName?.trim() ||
                          formatFriendlyHistoryTitle(
                            job.category_slug,
                            job.application_summary,
                          );
                        onCreateApplicationClick({
                          researchJobId: job.id,
                          suggestedTitle: fallbackTitle.slice(0, 200),
                          categorySlug: job.category_slug,
                          eligibleRequirementCount: eligibleCount,
                        });
                      } else {
                        onCreateApplicationClick();
                      }
                    }
                  : undefined
              }
              onLinkedApplication={(appId) => {
                setBundle((prev) =>
                  prev && prev.job && prev.job.id === job.id
                    ? { ...prev, job: { ...prev.job, application_id: appId } }
                    : prev,
                );
              }}
              onDocumentUploaded={(reqId) => {
                void handleUpdateTracking(reqId, "uploaded");
              }}
            />
          );
        })()
      ) : null}
    </section>
  );
}
