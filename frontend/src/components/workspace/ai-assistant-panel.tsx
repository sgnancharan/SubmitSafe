"use client";

import {
  ArrowUp,
  PanelRightClose,
  RefreshCw,
  Sparkles,
  X,
} from "lucide-react";
import * as React from "react";
import { cn } from "cn";
import {
  AssistantPromptChips,
  AssistantStatusNotice,
  AssistantUserMessage,
  StatusPill,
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
  /** Optional externally managed conversation history once live endpoint is wired. */
  conversation?: AssistantConversationTurn[];
  /** Explicit service state — defaults to honest `backend_unavailable`. */
  serviceState?: AssistantServiceState;
  /** Optional send handler once `POST /functions/v1/assistant` deployment is confirmed. */
  onSendMessage?: (text: string) => void;
  /** Optional retry handler. */
  onRetry?: () => void;
  /** Desktop collapse callback. */
  onCollapse?: () => void;
  /** Render inside a mobile bottom sheet overlay. */
  variant?: "rail" | "sheet";
  onCloseSheet?: () => void;
}

/**
 * Contextual SUBMITSAFE AI Assistant companion panel.
 *
 * Types align to `origin/backend-dev` commit `7169dc5` (`contracts/types.ts` &
 * `contracts/openapi.yaml`). Remote deployment of `POST /functions/v1/assistant`
 * is not yet confirmed, so this panel defaults honestly to `backend_unavailable`
 * and never calls Gemini directly from the browser.
 */
export function AiAssistantPanel({
  applicationTitle,
  missingCount,
  needsActionCount,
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

  const turns = conversation ?? localTurns;
  const effectiveState = conversation ? serviceState : localState;

  const prompts = React.useMemo(() => {
    const items: string[] = [];
    if (missingCount > 0) {
      items.push("What documents should I upload next?");
    }
    if (needsActionCount > 0) {
      items.push("How can I resolve flagged issues safely?");
    }
    items.push("Where can I get my income certificate?");
    items.push("What is verified vs starter guidance?");
    return items.slice(0, 3);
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
        "flex h-full flex-col bg-card",
        variant === "rail"
          ? "rounded-xl border border-rule-strong shadow-[var(--shadow-paper)]"
          : "rounded-t-2xl border-t border-rule-strong shadow-[var(--shadow-sheet)]",
      )}
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-2 border-b border-rule px-4 py-3.5">
        <div className="flex min-w-0 items-center gap-2">
          <span
            aria-hidden="true"
            className="size-2.5 shrink-0 rounded-full bg-electric"
          />
          <div className="min-w-0">
            <h2 className="truncate text-sm font-bold text-ink">
              AI Assistant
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
              className="grid size-7 place-items-center rounded-md border border-transparent text-ink-subtle ss-transition hover:border-rule hover:bg-porcelain hover:text-ink"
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

      {/* Body */}
      <div className="flex flex-1 flex-col gap-3.5 overflow-y-auto px-4 py-4">
        {turns.length === 0 ? (
          <div className="space-y-2 rounded-xl border border-rule bg-porcelain p-3.5 text-xs leading-relaxed text-ink-muted">
            <div className="flex items-center gap-1.5 font-semibold text-ink">
              <Sparkles className="size-3.5 text-electric" aria-hidden="true" />
              <span>Provenance-separated guidance</span>
            </div>
            <p>
              Answers separate confirmed facts, verified official guidance,
              unverified starter guidance, AI suggestions, and items that cannot
              be verified.
            </p>
          </div>
        ) : null}

        <div className="space-y-2">
          <span className="font-mono text-[10px] uppercase tracking-[0.06em] text-ink-subtle">
            Suggested questions
          </span>
          <AssistantPromptChips prompts={prompts} onSelect={handleSend} />
        </div>

        {turns.length > 0 ? (
          <div className="space-y-3" aria-label="Conversation history">
            {turns.map((turn) =>
              turn.role === "user" && turn.userText ? (
                <AssistantUserMessage key={turn.id} text={turn.userText} />
              ) : turn.assistantResponse ? (
                <AssistantProvenanceResponse
                  key={turn.id}
                  response={turn.assistantResponse}
                />
              ) : null,
            )}
          </div>
        ) : null}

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

        <div className="rounded-lg border border-rule bg-porcelain-subtle px-3 py-2 text-[11px] text-ink-subtle">
          <StatusPill tone="neutral" className="mb-1.5">
            Safety rule
          </StatusPill>
          <p className="leading-relaxed">
            Official links appear only when backed by verified provenance. Never
            alter official identity records or certificates.
          </p>
        </div>

        {!conversation && localTurns.length > 0 ? (
          <button
            type="button"
            onClick={() => {
              setLocalTurns([]);
              setLocalState("backend_unavailable");
            }}
            className="inline-flex w-fit items-center gap-1.5 text-xs font-medium text-ink-muted ss-transition hover:text-ink"
          >
            <RefreshCw className="size-3" aria-hidden="true" />
            Clear preview history
          </button>
        ) : null}
      </div>

      {/* Composer */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          handleSend(draft);
        }}
        className="border-t border-rule bg-porcelain-subtle p-3"
      >
        <label
          htmlFor={`workspace-assistant-input-${variant}`}
          className="sr-only"
        >
          Ask a question about your application checklist
        </label>
        <div className="flex items-center gap-2 rounded-lg border border-rule-strong bg-card px-2.5 py-1.5 focus-within:border-electric focus-within:ring-3 focus-within:ring-electric-tint">
          <input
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
            className="min-w-0 flex-1 bg-transparent text-sm text-ink placeholder:text-ink-subtle outline-none"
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
          <p className="mt-1.5 px-0.5 text-[10px] text-ink-subtle">
            Live assistant awaits remote deployment of{" "}
            <code className="font-mono">POST /functions/v1/assistant</code>.
          </p>
        )}
      </form>
    </div>
  );
}
