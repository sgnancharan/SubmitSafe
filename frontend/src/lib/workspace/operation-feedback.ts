import { EdgeFunctionError } from "../api/edge-client";

export type FeedbackTone = "ok" | "info" | "warn" | "err";

export interface OperationFeedbackItem {
  id: string;
  key?: string;
  tone: FeedbackTone;
  title: string;
  message: string;
  /** Persistent notifications stay visible until dismissed by the student. */
  persistent: boolean;
}

/**
 * Maps backend Edge Function / HTTP errors into calm, actionable, student-facing
 * feedback aligned to `origin/backend-dev` `7b065a2`.
 *
 * Guarantees:
 * - Never exposes raw stack traces, tokens, or sensitive document payloads.
 * - Never invents client-side countdown timers for HTTP `429` rate limits.
 * - Uses only server-provided retry hints when explicitly supplied.
 */
export function formatOperationErrorFeedback(
  err: unknown,
  fallback = "Something went wrong while completing that action. Please try again.",
): Omit<OperationFeedbackItem, "id"> {
  if (err instanceof EdgeFunctionError) {
    const retryAfter =
      err.details &&
      typeof err.details === "object" &&
      "retryAfterSeconds" in err.details &&
      typeof err.details.retryAfterSeconds === "number" &&
      Number.isFinite(err.details.retryAfterSeconds) &&
      err.details.retryAfterSeconds > 0
        ? Math.ceil(err.details.retryAfterSeconds)
        : null;

    if (err.status === 429 || err.code === "RATE_LIMITED") {
      return {
        key: "rate_limit",
        tone: "warn",
        title: "Too many requests",
        message: retryAfter
          ? `The processing service is busy. Wait about ${retryAfter} seconds before trying again.`
          : "The processing service is temporarily busy. Wait briefly before trying again.",
        persistent: true,
      };
    }

    if (err.status === 401) {
      return {
        key: "auth_expired",
        tone: "err",
        title: "Session expired",
        message: "Please sign in again to continue working on your application.",
        persistent: true,
      };
    }

    switch (err.code) {
      case "ANALYSIS_IN_PROGRESS":
        return {
          key: "analysis_in_progress",
          tone: "info",
          title: "Verification already running",
          message:
            "Application verification is already in progress. Wait for the current run to finish.",
          persistent: true,
        };
      case "ANALYSIS_LOCK_LOST":
      case "EXTRACTION_LOCK_LOST":
        return {
          key: "lock_lost",
          tone: "warn",
          title: "Processing lease interrupted",
          message:
            "Another request took over this operation. Check the latest state before retrying.",
          persistent: true,
        };
      case "EXTRACTION_IN_PROGRESS":
        return {
          key: "extraction_in_progress",
          tone: "info",
          title: "Document is being processed",
          message:
            "Your document is being processed. Wait until extraction completes before retrying.",
          persistent: true,
        };
      case "REVALIDATION_REQUIRED":
        return {
          key: "revalidation_required",
          tone: "warn",
          title: "Revalidation required",
          message:
            "This finding cannot be marked resolved manually until a passing revalidation confirms the fix.",
          persistent: true,
        };
      case "DOCUMENT_DELETING":
        return {
          key: "doc_deleting",
          tone: "info",
          title: "Deletion in progress",
          message:
            "This document is currently being removed. Refresh once deletion completes.",
          persistent: true,
        };
      case "PARTIAL_ANALYSIS_NOT_SUPPORTED":
        return {
          key: "partial_not_supported",
          tone: "warn",
          title: "Full application analysis required",
          message:
            "Run verification across the complete application rather than a single file.",
          persistent: true,
        };
      case "AI_NOT_CONFIGURED":
      case "SERVICE_UNAVAILABLE":
        return {
          key: "backend_unavailable",
          tone: "warn",
          title: "Service unavailable",
          message:
            "This service is not currently available in this environment. Existing files and reports are preserved.",
          persistent: true,
        };
      default:
        return {
          tone: "err",
          title: "Action could not complete",
          message: err.message || fallback,
          persistent: true,
        };
    }
  }

  if (err instanceof TypeError && /fetch|network/i.test(err.message)) {
    return {
      key: "network_error",
      tone: "err",
      title: "Connection interrupted",
      message:
        "Unable to reach the server. Check your connection and retry — no existing documents were changed.",
      persistent: true,
    };
  }

  return {
    tone: "err",
    title: "Action could not complete",
    message: err instanceof Error && err.message ? err.message : fallback,
    persistent: true,
  };
}
