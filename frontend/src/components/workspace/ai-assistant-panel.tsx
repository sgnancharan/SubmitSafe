"use client";

import {
  ArrowUp,
  PanelRightClose,
  RefreshCw,
  X,
} from "lucide-react";
import * as React from "react";
import { cn } from "cn";
import {
  AssistantPromptChips,
  AssistantStatusNotice,
  AssistantUserMessage,
} from "@/components/design-system";
import { AssistantProvenanceResponse } from "@/components/workspace/assistant-provenance-response";
import {
  ASSISTANT_QUESTION_MAX_LENGTH,
  ASSISTANT_QUESTION_MIN_LENGTH,
  type AssistantConversationTurn,
  type AssistantServiceState,
} from "@/lib/workspace/assistant-types";

interface AiAssistantPanelProps {
  applicationTitle: string;
  missingCount: number;
  needsActionCount: number;
  /** Current workspace counts used strictly to flag when a reply's snapshot is older. */
  currentUploadedCount?: number;
  currentConfirmedCount?: number;
  conversation?: AssistantConversationTurn[];
  serviceState?: AssistantServiceState;
  /** Optional prefilled composer question triggered by "Ask AI about this document". */
  prefilledDraft?: { id: number; text: string } | null;
  onSendMessage?: (text: string) => void;
  onRetry?: () => void;
  onCollapse?: () => void;
  variant?: "rail" | "sheet";
  onCloseSheet?: () => void;
}

/**
 * Compact, conversational SUBMITSAFE AI Assistant companion panel.
 *
 * Defaults honestly to `backend_unavailable` until remote deployment of
 * `POST /functions/v1/assistant` is confirmed. Never rewrites backend
 * response snapshots — instead flags when workspace state changed afterward.
 */
export function AiAssistantPanel({
  applicationTitle,
  missingCount,
  needsActionCount,
  currentUploadedCount,
  currentConfirmedCount,
  prefilledDraft = null,
  conversation,
  serviceState = "backend_unavailable",
  onSendMessage,
  onRetry,
  onCollapse,
  variant = "rail",
  onCloseSheet,
}: AiAssistantPanelProps) {
  const [draft, setDraft] = React.useState("");
  const [validationError, setValidationError] = React.useState<string | null>(
    null,
  );
  const [localTurns, setLocalTurns] = React.useState<
    AssistantConversationTurn[]
  >([]);
  const [localState, setLocalState] =
    React.useState<AssistantServiceState>(serviceState);
  const endRef = React.useRef<HTMLDivElement>(null);
  const inputRef = React.useRef<HTMLInputElement>(null);

  // Sync contextual prefill into composer cleanly without auto-submitting or
  // leaking drafts across application switches.
  const [appliedPrefillId, setAppliedPrefillId] = React.useState<number | null>(
    null,
  );
  const [lastAppTitle, setLastAppTitle] = React.useState(applicationTitle);
  if (applicationTitle !== lastAppTitle) {
    setLastAppTitle(applicationTitle);
    setDraft("");
    setValidationError(null);
    setLocalTurns([]);
    setAppliedPrefillId(null);
  }
  if (prefilledDraft && prefilledDraft.id !== appliedPrefillId) {
    setAppliedPrefillId(prefilledDraft.id);
    setDraft(prefilledDraft.text);
    setValidationError(null);
  }

  React.useEffect(() => {
    if (prefilledDraft && prefilledDraft.id === appliedPrefillId) {
      inputRef.current?.focus();
    }
  }, [prefilledDraft, appliedPrefillId]);

  const turns = conversation ?? localTurns;
  const effectiveState = conversation ? serviceState : localState;

  React.useEffect(() => {
    if (turns.length > 0) {
      endRef.current?.scrollIntoView({ block: "end", behavior: "smooth" });
    }
  }, [turns.length]);

  const prompts = React.useMemo(() => {
    const items: string[] = [];
    if (missingCount > 0) {
      items.push("What should I upload next?");
    } else if (needsActionCount > 0) {
      items.push("How can I fix flagged issues safely?");
    }
    items.push("Where can I get my income certificate?");
    return items.slice(0, 2);
  }, [missingCount, needsActionCount]);

  function handleSend(text: string) {
    const trimmed = text.trim();
    if (trimmed.length < ASSISTANT_QUESTION_MIN_LENGTH) {
      setValidationError(
        `Enter at least ${ASSISTANT_QUESTION_MIN_LENGTH} characters.`,
      );
      return;
    }
    if (trimmed.length > ASSISTANT_QUESTION_MAX_LENGTH) {
      setValidationError(
        `Keep your question under ${ASSISTANT_QUESTION_MAX_LENGTH} characters.`,
      );
      return;
    }

    setValidationError(null);
    setDraft("");

    if (onSendMessage) {
      onSendMessage(trimmed);
      return;
    }

    setLocalTurns((prev) => [
      ...prev,
      { id: `u-${Date.now()}`, role: "user", userText: trimmed },
    ]);
    setLocalState("backend_unavailable");
  }

  return (
    <div
      className={cn(
        "flex h-full min-h-0 flex-col bg-card",
        variant === "rail"
          ? "rounded-xl border border-rule shadow-[var(--shadow-paper)]"
          : "rounded-t-2xl border-t border-rule-strong shadow-[var(--shadow-sheet)]",
      )}
    >
      {/* Pinned Header */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-rule px-4 py-3">
        <div className="flex min-w-0 items-center gap-2">
          <span
            aria-hidden="true"
            className="size-2 shrink-0 rounded-full bg-electric"
          />
          <div className="min-w-0">
            <h2 className="truncate text-[13.5px] font-bold text-ink">
              Assistant
            </h2>
            <p className="truncate text-[11px] text-ink-subtle">
              {applicationTitle}
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {variant === "rail" && onCollapse ? (
            <button
              type="button"
              onClick={onCollapse}
              aria-label="Collapse AI Assistant panel"
              className="grid size-7 place-items-center rounded-md text-ink-subtle ss-transition hover:bg-porcelain hover:text-ink"
            >
              <PanelRightClose className="size-4" aria-hidden="true" />
            </button>
          ) : null}
          {variant === "sheet" && onCloseSheet ? (
            <button
              type="button"
              onClick={onCloseSheet}
              aria-label="Close AI Assistant sheet"
              className="grid size-8 place-items-center rounded-lg border border-rule text-ink-muted ss-transition hover:border-ink hover:text-ink"
            >
              <X className="size-4" aria-hidden="true" />
            </button>
          ) : null}
        </div>
      </div>

      {/* Independently Scrollable Conversation */}
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 py-3.5">
        {turns.length === 0 ? (
          <div className="space-y-3">
            <p className="text-[12.5px] leading-relaxed text-ink-muted">
              Ask about required documents, where to obtain them, or how to fix
              flagged issues safely.
            </p>
            <div className="space-y-1.5">
              <span className="text-[11px] font-medium text-ink-subtle">
                Try asking
              </span>
              <AssistantPromptChips prompts={prompts} onSelect={handleSend} />
            </div>
          </div>
        ) : (
          <div className="space-y-3" aria-label="Conversation history">
            {turns.map((turn) => {
              if (turn.role === "user" && turn.userText) {
                return (
                  <AssistantUserMessage key={turn.id} text={turn.userText} />
                );
              }
              if (turn.assistantResponse) {
                const ctx = turn.assistantResponse.contextSummary;
                const snapshotStale = Boolean(
                  ctx &&
                    ((currentUploadedCount !== undefined &&
                      ctx.uploadedDocumentCount !== currentUploadedCount) ||
                      (currentConfirmedCount !== undefined &&
                        ctx.confirmedRequirementCount !== currentConfirmedCount)),
                );
                return (
                  <AssistantProvenanceResponse
                    key={turn.id}
                    response={turn.assistantResponse}
                    snapshotStale={snapshotStale}
                  />
                );
              }
              return null;
            })}
          </div>
        )}

        {effectiveState !== "idle" ? (
          <AssistantStatusNotice
            state={effectiveState}
            onRetry={() => {
              if (onRetry) {
                onRetry();
              } else {
                setLocalState("backend_unavailable");
              }
            }}
          />
        ) : null}

        {!conversation && localTurns.length > 0 ? (
          <button
            type="button"
            onClick={() => {
              setLocalTurns([]);
              setLocalState("backend_unavailable");
            }}
            className="inline-flex w-fit items-center gap-1.5 text-[11.5px] font-medium text-ink-muted ss-transition hover:text-ink"
          >
            <RefreshCw className="size-3" aria-hidden="true" />
            Clear history
          </button>
        ) : null}

        <div ref={endRef} />
      </div>

      {/* Pinned Compact Composer */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          handleSend(draft);
        }}
        className="shrink-0 border-t border-rule bg-card p-3"
      >
        <label
          htmlFor={`workspace-assistant-input-${variant}`}
          className="sr-only"
        >
          Ask a question about your application checklist
        </label>
        <div className="flex items-center gap-2 rounded-lg border border-rule-strong bg-porcelain px-2.5 py-1.5 focus-within:border-electric focus-within:bg-card focus-within:ring-2 focus-within:ring-electric-tint">
          <input
            ref={inputRef}
            id={`workspace-assistant-input-${variant}`}
            type="text"
            value={draft}
            maxLength={ASSISTANT_QUESTION_MAX_LENGTH}
            onChange={(e) => {
              setDraft(e.target.value);
              if (validationError) {
                setValidationError(null);
              }
            }}
            placeholder="Ask a question..."
            className="min-w-0 flex-1 bg-transparent text-[13px] text-ink placeholder:text-ink-subtle outline-none"
          />
          <button
            type="submit"
            disabled={!draft.trim() || effectiveState === "loading"}
            aria-label="Send question"
            className="grid size-7 shrink-0 place-items-center rounded-md bg-electric text-white ss-transition hover:bg-electric-hover disabled:cursor-not-allowed disabled:opacity-40"
          >
            <ArrowUp className="size-4" aria-hidden="true" />
          </button>
        </div>
        {validationError ? (
          <p className="mt-1 px-0.5 text-[10.5px] text-error" role="alert">
            {validationError}
          </p>
        ) : (
          <p className="mt-1 px-0.5 text-[10px] text-ink-subtle">
            Never alter official IDs. Verified links only.
          </p>
        )}
      </form>
    </div>
  );
}
