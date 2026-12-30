import {
  type AnalyzeApplicationResponse,
  type AnalysisContinuationResponse,
  type EdgeClient,
  isAnalysisContinuationResponse,
  type RevalidateApplicationResponse,
} from "../api/edge-client";

export const DEFAULT_MAX_ANALYSIS_CONTINUATION_ATTEMPTS = 6;

export interface AnalysisContinuationProgress {
  attempt: number;
  maxAttempts: number;
  completedDocuments: number;
  remainingDocuments: number;
  totalDocuments: number;
}

export type BoundedAnalysisOutcome =
  | {
    completed: true;
    result: AnalyzeApplicationResponse | RevalidateApplicationResponse;
    attempts: number;
  }
  | {
    completed: false;
    continuation: AnalysisContinuationResponse;
    attempts: number;
    reason: "max_attempts" | "no_progress";
  };

/**
 * Shared bounded retry loop for `POST /analyze` and `POST /revalidate` HTTP 202
 * `ANALYSIS_CONTINUATION_REQUIRED` responses (BH-05).
 *
 * - Never treats HTTP 202 as completed.
 * - Retries strictly with the backend-provided `suggestedRetryPayload`.
 * - Stops safely after `maxAttempts` or if remaining document count fails to decrease.
 */
export async function runAnalysisWithContinuation(params: {
  client: Pick<EdgeClient, "analyzeApplication" | "revalidateApplication">;
  mode: "analyze" | "revalidate";
  applicationId: string;
  invalidationReason?: "document_replaced" | "template_updated" | "manual";
  forceReextract?: boolean;
  maxAttempts?: number;
  onProgress?: (progress: AnalysisContinuationProgress) => void;
}): Promise<BoundedAnalysisOutcome> {
  const maxAttempts = Math.max(
    1,
    params.maxAttempts ?? DEFAULT_MAX_ANALYSIS_CONTINUATION_ATTEMPTS,
  );

  let nextPayload: { applicationId: string; forceReextract?: boolean } = {
    applicationId: params.applicationId,
    ...(params.forceReextract !== undefined
      ? { forceReextract: params.forceReextract }
      : {}),
  };
  let previousRemaining = Number.POSITIVE_INFINITY;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const response = params.mode === "analyze" || attempt > 1
      ? await params.client.analyzeApplication(nextPayload)
      : await params.client.revalidateApplication({
        applicationId: params.applicationId,
        ...(params.invalidationReason
          ? { invalidationReason: params.invalidationReason }
          : {}),
      });

    if (!isAnalysisContinuationResponse(response)) {
      return {
        completed: true,
        result: response,
        attempts: attempt,
      };
    }

    const total = Math.max(0, response.totalDocuments);
    const remaining = Math.max(0, response.remainingDocumentCount);
    const completedDocuments = Math.max(0, total - remaining);

    params.onProgress?.({
      attempt,
      maxAttempts,
      completedDocuments,
      remainingDocuments: remaining,
      totalDocuments: total,
    });

    if (remaining >= previousRemaining && attempt > 1) {
      return {
        completed: false,
        continuation: response,
        attempts: attempt,
        reason: "no_progress",
      };
    }

    if (attempt >= maxAttempts) {
      return {
        completed: false,
        continuation: response,
        attempts: attempt,
        reason: "max_attempts",
      };
    }

    previousRemaining = remaining;
    nextPayload = response.suggestedRetryPayload;
  }

  throw new Error("Analysis continuation stopped unexpectedly.");
}
