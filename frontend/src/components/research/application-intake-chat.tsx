"use client";

import {
  AlertCircle,
  CheckCircle2,
  Edit3,
  Loader2,
  MessageSquareText,
  RefreshCw,
  Search,
  Send,
  Sparkles,
} from "lucide-react";
import * as React from "react";
import { cn } from "cn";
import { sendIntakeChatMessage } from "@/lib/research/client";
import { resolveResearchCtaState } from "@/lib/research/readiness";
import {
  advanceSessionFence,
  createSessionFenceState,
  isAbortError,
  isRequestForActiveSession,
} from "@/lib/supabase/session-isolation";
import {
  CATEGORY_PRESETS,
  type ApplicationIntakeContext,
  type IntakeConversationDto,
  type IntakeReadinessSignal,
  type ResearchJobStatus,
} from "@/lib/research/types";

interface ApplicationIntakeChatProps {
  expectedUserId?: string;
  sessionEpoch?: number;
  conversation: IntakeConversationDto | null;
  onConversationChange: (conversation: IntakeConversationDto) => void;
  onResetConversation?: () => void;
  onDetailsChanged?: () => void;
  onStartResearch: (conversation: IntakeConversationDto) => void;
  startingResearch?: boolean;
  researchActiveForConversation?: boolean;
  latestJobForConversation?: {
    id: string;
    status: ResearchJobStatus;
    error_message: string | null;
  } | null;
  completedRequirementsCount?: number | null;
  researchErrorMessage?: string | null;
  researchDisabledReason?: string | null;
  researchSuccessMessage?: string | null;
}

const CONTEXT_FIELDS: Array<{
  key: keyof ApplicationIntakeContext;
  label: string;
  placeholder: string;
}> = [
  {
    key: "applicationName",
    label: "Application / Program",
    placeholder: "e.g. Post Matric Scholarship",
  },
  {
    key: "organization",
    label: "Organization / Department",
    placeholder: "e.g. Dept. of Social Welfare",
  },
  {
    key: "country",
    label: "Country",
    placeholder: "e.g. India",
  },
  {
    key: "stateOrRegion",
    label: "State / Region",
    placeholder: "e.g. Andhra Pradesh",
  },
  {
    key: "educationLevel",
    label: "Education / Level",
    placeholder: "e.g. Undergraduate B.Tech",
  },
  {
    key: "academicYearOrCycle",
    label: "Cycle / Year",
    placeholder: "e.g. 2026-27",
  },
  {
    key: "officialUrl",
    label: "Official Link (optional)",
    placeholder: "https://...",
  },
];

export function ApplicationIntakeChat({
  expectedUserId,
  sessionEpoch = 1,
  conversation,
  onConversationChange,
  onResetConversation,
  onDetailsChanged,
  onStartResearch,
  startingResearch = false,
  researchActiveForConversation = false,
  latestJobForConversation = null,
  completedRequirementsCount = null,
  researchErrorMessage = null,
  researchDisabledReason = null,
  researchSuccessMessage = null,
}: ApplicationIntakeChatProps) {
  const [input, setInput] = React.useState("");
  const [pendingUserMessage, setPendingUserMessage] = React.useState<
    string | null
  >(null);
  const [sending, setSending] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [whyMoreInfo, setWhyMoreInfo] = React.useState<string | null>(null);
  const [followUps, setFollowUps] = React.useState<string[]>([]);
  const [readinessSignal, setReadinessSignal] =
    React.useState<IntakeReadinessSignal | null>(null);
  const [detailsChangedPending, setDetailsChangedPending] =
    React.useState(false);
  const [editingContext, setEditingContext] = React.useState(false);
  const [draftContext, setDraftContext] =
    React.useState<ApplicationIntakeContext>({});
  const transcriptEndRef = React.useRef<HTMLDivElement>(null);
  const requestFenceRef = React.useRef(
    createSessionFenceState(expectedUserId ?? null, sessionEpoch),
  );
  const activeAbortRef = React.useRef<AbortController | null>(null);

  React.useEffect(() => {
    requestFenceRef.current = advanceSessionFence(
      requestFenceRef.current,
      expectedUserId ?? null,
    );
    return () => {
      activeAbortRef.current?.abort();
      activeAbortRef.current = null;
    };
  }, [expectedUserId, sessionEpoch]);

  const messages = conversation?.messages ?? [];

  React.useEffect(() => {
    transcriptEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages.length, pendingUserMessage, sending]);

  async function handleSend(rawText?: string) {
    const text = (rawText ?? input).trim();
    if (!text || sending) return;

    const requestUserId = requestFenceRef.current.activeUserId;
    const requestEpoch = requestFenceRef.current.epoch;
    const controller = new AbortController();
    activeAbortRef.current?.abort();
    activeAbortRef.current = controller;
    const isCurrent = () =>
      isRequestForActiveSession(
        requestFenceRef.current,
        requestUserId,
        requestEpoch,
      );

    setError(null);
    setPendingUserMessage(text);
    setSending(true);
    try {
      const res = await sendIntakeChatMessage(
        {
          conversationId: conversation?.id ?? null,
          message: text,
        },
        {
          signal: controller.signal,
          expectedUserId: requestUserId ?? undefined,
        },
      );
      if (!isCurrent()) return;
      onConversationChange(res.conversation);
      setReadinessSignal({
        ready_for_research: res.ready_for_research,
        missing_fields: res.missing_fields,
        optional_fields: res.optional_fields,
        readiness_reason: res.readiness_reason,
      });
      setDetailsChangedPending(false);
      setFollowUps(res.followUpQuestions ?? []);
      setWhyMoreInfo(res.whyMoreInfoMatters ?? null);
      if (!rawText) setInput("");
    } catch (err) {
      if (!isCurrent() || isAbortError(err)) return;
      setError(
        err instanceof Error
          ? err.message
          : "Unable to send message right now. Please try again.",
      );
    } finally {
      if (isCurrent()) {
        setPendingUserMessage(null);
        setSending(false);
      }
      if (activeAbortRef.current === controller) {
        activeAbortRef.current = null;
      }
    }
  }

  async function handleSaveCorrections(e: React.FormEvent) {
    e.preventDefault();
    if (sending) return;
    const requestUserId = requestFenceRef.current.activeUserId;
    const requestEpoch = requestFenceRef.current.epoch;
    const controller = new AbortController();
    activeAbortRef.current?.abort();
    activeAbortRef.current = controller;
    const isCurrent = () =>
      isRequestForActiveSession(
        requestFenceRef.current,
        requestUserId,
        requestEpoch,
      );

    setError(null);
    setSending(true);
    try {
      const res = await sendIntakeChatMessage(
        {
          conversationId: conversation?.id ?? null,
          contextOverride: draftContext,
        },
        {
          signal: controller.signal,
          expectedUserId: requestUserId ?? undefined,
        },
      );
      if (!isCurrent()) return;
      onConversationChange(res.conversation);
      // Invalidate any prior readiness decision immediately after context edits.
      setReadinessSignal({
        ready_for_research: false,
        missing_fields: res.missing_fields,
        optional_fields: res.optional_fields,
        readiness_reason:
          res.readiness_reason ??
          "Application details changed. Send a message so I can confirm readiness before starting research.",
      });
      setDetailsChangedPending(true);
      setFollowUps([]);
      setEditingContext(false);
      onDetailsChanged?.();
    } catch (err) {
      if (!isCurrent() || isAbortError(err)) return;
      setError(
        err instanceof Error
          ? err.message
          : "Unable to update application details.",
      );
    } finally {
      if (isCurrent()) {
        setSending(false);
      }
      if (activeAbortRef.current === controller) {
        activeAbortRef.current = null;
      }
    }
  }

  const contextEntries = CONTEXT_FIELDS.filter((f) => {
    const val = conversation?.intake_context?.[f.key];
    return typeof val === "string" && val.trim().length > 0;
  });

  const ctaState = resolveResearchCtaState({
    conversation,
    readinessSignal,
    hasFollowUpQuestions: followUps.length > 0,
    isResearchStarting: startingResearch,
    isResearchActiveForConversation: researchActiveForConversation,
    detailsChangedPendingReassessment: detailsChangedPending,
    latestJobForConversation,
    completedRequirementsCount,
    researchErrorMessage,
  });
  const missingFields = ctaState.missingFields;
  const optionalFields = ctaState.optionalFields;
  const readyForResearch = ctaState.readyForResearch;
  const readinessReason = ctaState.readinessReason;

  return (
    <div className="rounded-xl border border-rule bg-card p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-rule pb-4">
        <div className="flex items-start gap-2.5">
          <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-primary/25 bg-primary/10 text-primary">
            <MessageSquareText className="h-4 w-4" aria-hidden="true" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-ink">
              Application Intake Assistant
            </h2>
            <p className="text-xs text-ink-muted">
              Chat naturally about what you are applying for. We ask only the
              follow-up questions needed to search official sources.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {conversation && onResetConversation ? (
            <button
              type="button"
              disabled={sending || startingResearch}
              onClick={() => {
                setError(null);
                setFollowUps([]);
                setWhyMoreInfo(null);
                setReadinessSignal(null);
                setDetailsChangedPending(false);
                setEditingContext(false);
                setInput("");
                onResetConversation();
              }}
              className="rounded-md border border-rule bg-background px-2.5 py-1.5 text-xs font-medium text-ink-muted transition hover:bg-muted hover:text-ink disabled:opacity-50"
            >
              New chat
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => {
              setDraftContext(conversation?.intake_context ?? {});
              setEditingContext((v) => !v);
            }}
            className="inline-flex items-center gap-1.5 rounded-md border border-rule bg-background px-2.5 py-1.5 text-xs font-medium text-ink transition hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
            {editingContext ? "Close editor" : "Edit details"}
          </button>
        </div>
      </div>

      {/* Category quick-start pills */}
      {messages.length === 0 && !editingContext ? (
        <div className="mt-4">
          <p className="mb-2 text-[11px] font-medium uppercase tracking-wide text-ink-muted">
            Choose a category or type below
          </p>
          <div className="flex flex-wrap gap-1.5">
            {CATEGORY_PRESETS.map((preset) => (
              <button
                key={preset.slug}
                type="button"
                disabled={sending}
                onClick={() => setInput(preset.examplePrompt)}
                className="rounded-full border border-rule bg-background px-3 py-1 text-xs font-medium text-ink transition hover:border-primary/40 hover:bg-primary/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
              >
                {preset.label}
              </button>
            ))}
          </div>
        </div>
      ) : null}

      {/* Inline structured context correction form */}
      {editingContext ? (
        <form
          onSubmit={handleSaveCorrections}
          className="mt-4 rounded-lg border border-rule bg-background/70 p-3.5"
        >
          <div className="grid gap-3 sm:grid-cols-2">
            {CONTEXT_FIELDS.map((field) => (
              <label key={field.key} className="block space-y-1">
                <span className="text-[11px] font-medium text-ink-muted">
                  {field.label}
                </span>
                <input
                  type="text"
                  value={draftContext[field.key] ?? ""}
                  onChange={(e) =>
                    setDraftContext((prev) => ({
                      ...prev,
                      [field.key]: e.target.value,
                    }))
                  }
                  placeholder={field.placeholder}
                  className="h-9 w-full rounded-md border border-rule bg-card px-2.5 text-xs text-ink placeholder:text-ink-muted/70 focus:outline-none focus:ring-2 focus:ring-ring"
                />
              </label>
            ))}
          </div>
          <div className="mt-3 flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setEditingContext(false)}
              className="rounded-md border border-rule px-3 py-1.5 text-xs font-medium text-ink hover:bg-muted"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={sending}
              className="inline-flex items-center gap-1.5 rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50"
            >
              {sending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
              Save details
            </button>
          </div>
        </form>
      ) : null}

      {/* Extracted context summary chips */}
      {contextEntries.length > 0 ? (
        <div className="mt-4 flex flex-wrap gap-1.5">
          {contextEntries.map((f) => (
            <span
              key={f.key}
              className="inline-flex items-center gap-1 rounded-md border border-primary/20 bg-primary/5 px-2 py-1 text-[11px] text-ink"
            >
              <span className="font-medium text-ink-muted">{f.label}:</span>
              <span className="max-w-[200px] truncate font-medium">
                {conversation?.intake_context?.[f.key]}
              </span>
            </span>
          ))}
        </div>
      ) : null}

      {/* Conversation transcript (always visible so users see the chat UI immediately) */}
      <div
        className="mt-4 max-h-80 min-h-[136px] space-y-2.5 overflow-y-auto rounded-lg border border-rule bg-background/50 p-3"
        aria-live="polite"
        aria-label="Intake assistant conversation"
      >
        {messages.length === 0 && !pendingUserMessage ? (
          <div className="flex justify-start">
            <div className="max-w-[85%] rounded-lg border border-rule bg-card px-3 py-2 text-xs leading-relaxed text-ink">
              Hi! Tell me what application you&apos;re preparing for — for
              example,{" "}
              <span className="font-medium">
                &ldquo;I want to apply for the NSRIT scholarship.&rdquo;
              </span>{" "}
              I&apos;ll ask only the missing follow-up questions before
              researching official requirements.
            </div>
          </div>
        ) : null}

        {messages.map((msg, idx) => (
          <div
            key={`${msg.createdAt}-${idx}`}
            className={cn(
              "flex",
              msg.role === "user" ? "justify-end" : "justify-start",
            )}
          >
            <div
              className={cn(
                "max-w-[85%] rounded-lg px-3 py-2 text-xs leading-relaxed",
                msg.role === "user"
                  ? "bg-primary text-primary-foreground"
                  : "border border-rule bg-card text-ink",
              )}
            >
              {msg.content}
            </div>
          </div>
        ))}

        {pendingUserMessage ? (
          <div className="flex justify-end">
            <div className="max-w-[85%] rounded-lg bg-primary/85 px-3 py-2 text-xs leading-relaxed text-primary-foreground">
              {pendingUserMessage}
            </div>
          </div>
        ) : null}

        {sending && pendingUserMessage ? (
          <div className="flex justify-start" role="status">
            <div className="inline-flex items-center gap-2 rounded-lg border border-rule bg-card px-3 py-2 text-xs text-ink-muted">
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              <span>Thinking…</span>
            </div>
          </div>
        ) : null}

        <div ref={transcriptEndRef} />
      </div>

      {/* Clarification / reassessment banner — shown strictly in HIDDEN state when AI has not confirmed readiness */}
      {conversation &&
      ctaState.phase === "hidden" &&
      (missingFields.length > 0 || detailsChangedPending || readinessReason) ? (
        <div
          role="status"
          className="mt-3 rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-900 dark:text-amber-200"
        >
          {missingFields.length > 0 ? (
            <>
              <p className="font-medium">
                Still needed before official research:
              </p>
              <p className="mt-0.5">
                {missingFields.map((f) => f.label).join(", ")}
                {whyMoreInfo ? ` — ${whyMoreInfo}` : ""}
              </p>
            </>
          ) : (
            <p className="font-medium">
              {detailsChangedPending
                ? "Details updated — confirm to reassess readiness"
                : "A bit more clarification is needed"}
            </p>
          )}
          {readinessReason ? (
            <p className="mt-1 text-[11px] opacity-90">{readinessReason}</p>
          ) : null}
        </div>
      ) : null}

      {/* Follow-up suggestions */}
      {followUps.length > 0 && !readyForResearch ? (
        <div className="mt-3 flex flex-wrap gap-1.5">
          {followUps.map((q) => (
            <button
              key={q}
              type="button"
              onClick={() => setInput(q)}
              className="rounded-md border border-rule bg-background px-2.5 py-1 text-left text-[11px] text-ink-muted transition hover:text-ink"
            >
              {q}
            </button>
          ))}
        </div>
      ) : null}

      {error ? (
        <div
          role="alert"
          className="mt-3 flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive"
        >
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>{error}</span>
        </div>
      ) : null}

      {/* Message composer */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void handleSend();
        }}
        className="mt-4 flex flex-col gap-2 sm:flex-row"
      >
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          disabled={sending}
          placeholder="Example: I want to apply for a government scholarship for engineering students in Andhra Pradesh."
          aria-label="Describe the application you want to prepare for"
          className="h-10 flex-1 rounded-lg border border-rule bg-background px-3 text-sm text-ink placeholder:text-ink-muted/70 focus:outline-none focus:ring-2 focus:ring-ring disabled:opacity-60"
        />
        <button
          type="submit"
          disabled={sending || input.trim().length < 2}
          className="inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground transition hover:opacity-90 disabled:opacity-50"
        >
          {sending ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          ) : (
            <Send className="h-4 w-4" aria-hidden="true" />
          )}
          Send
        </button>
      </form>

      {/* Mutually Exclusive Research CTA Lifecycle: READY | RESEARCHING | COMPLETED | FAILED */}
      {ctaState.phase === "ready" && conversation ? (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2.5">
          <div className="space-y-0.5 text-xs text-emerald-900 dark:text-emerald-200">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>
                {readinessReason ||
                  "Ready to search official sources and verify required documents."}
              </span>
            </div>
            {optionalFields.length > 0 ? (
              <p className="pl-6 text-[11px] opacity-85">
                Optional: {optionalFields.map((f) => f.label).join(", ")} can be
                added via Edit details if needed.
              </p>
            ) : null}
          </div>
          <button
            type="button"
            disabled={Boolean(researchDisabledReason)}
            onClick={() => {
              if (!researchDisabledReason) {
                onStartResearch(conversation);
              }
            }}
            className="inline-flex items-center gap-1.5 rounded-md bg-emerald-700 px-3.5 py-1.5 text-xs font-medium text-white transition hover:bg-emerald-800 disabled:opacity-50"
            title={researchDisabledReason ?? undefined}
          >
            <Search className="h-3.5 w-3.5" aria-hidden="true" />
            Research requirements
          </button>
        </div>
      ) : null}

      {ctaState.phase === "researching" ? (
        <div
          role="status"
          aria-live="polite"
          className="mt-4 flex items-start gap-2.5 rounded-lg border border-primary/25 bg-primary/5 px-3.5 py-2.5 text-xs text-ink"
        >
          <Loader2
            className="mt-0.5 h-4 w-4 shrink-0 animate-spin text-primary"
            aria-hidden="true"
          />
          <div className="space-y-0.5">
            <p className="font-medium">Researching requirements...</p>
            {ctaState.progressMessage ? (
              <p className="text-[11px] text-ink-muted">
                {ctaState.progressMessage}
              </p>
            ) : null}
          </div>
        </div>
      ) : null}

      {ctaState.phase === "completed" ? (
        <div
          role="status"
          className="mt-4 flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-900 dark:text-emerald-200"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>
            {researchSuccessMessage ||
              (typeof ctaState.completedRequirementsCount === "number"
                ? `Research complete — found ${ctaState.completedRequirementsCount} requirement${ctaState.completedRequirementsCount === 1 ? "" : "s"} below.`
                : "Research complete — review your summary and requirements below.")}
          </span>
        </div>
      ) : null}

      {ctaState.phase === "failed" && conversation ? (
        <div
          role="alert"
          className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/30 bg-destructive/10 px-3.5 py-2.5 text-xs text-destructive"
        >
          <div className="flex min-w-0 flex-1 items-start gap-2">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              {ctaState.errorMessage ||
                "We could not finish researching requirements. Please retry."}
            </span>
          </div>
          <button
            type="button"
            disabled={Boolean(researchDisabledReason)}
            onClick={() => {
              if (!researchDisabledReason) {
                onStartResearch(conversation);
              }
            }}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-destructive/40 bg-background px-3 py-1.5 text-xs font-medium text-destructive transition hover:bg-destructive/10 disabled:opacity-50"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            Retry research
          </button>
        </div>
      ) : null}

      {researchDisabledReason ? (
        <p className="mt-2 flex items-center gap-1.5 text-[11px] text-ink-muted">
          <Sparkles className="h-3 w-3 shrink-0" aria-hidden="true" />
          {researchDisabledReason}
        </p>
      ) : null}
    </div>
  );
}
