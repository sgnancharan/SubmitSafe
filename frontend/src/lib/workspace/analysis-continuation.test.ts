import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  type AnalyzeApplicationResponse,
  type AnalysisContinuationResponse,
  EdgeFunctionError,
} from "../api/edge-client";
import {
  type AnalysisContinuationProgress,
  runAnalysisWithContinuation,
} from "./analysis-continuation";

const COMPLETED: AnalyzeApplicationResponse = {
  verificationRunId: "run-1",
  applicationId: "app-1",
  status: "completed",
  overallReadiness: "ready",
  readinessScore: { total: 95, max: 100, components: [] },
  summary: "Ready",
  disclaimer: "Info only",
  findings: [],
  documentStatuses: [],
  reusedExtractions: 2,
  reprocessedDocuments: 1,
  invalidatedRunCount: 0,
};

function makePartial(remaining: number): AnalysisContinuationResponse {
  return {
    status: "partial",
    code: "ANALYSIS_CONTINUATION_REQUIRED",
    retryable: true,
    applicationId: "app-1",
    processedCount: 3 - remaining,
    reusedCount: 0,
    remainingDocumentCount: remaining,
    remainingDocumentIds: Array.from({ length: remaining }, (_, i) => `d-${i}`),
    totalDocuments: 3,
    suggestedRetryPayload: { applicationId: "app-1", forceReextract: false },
    message: "Partial progress saved.",
  };
}

describe("runAnalysisWithContinuation", () => {
  it("retries HTTP 202 using suggestedRetryPayload until HTTP 200 completed", async () => {
    const calls: Array<{ kind: string; payload: unknown }> = [];
    const progressEvents: AnalysisContinuationProgress[] = [];

    const outcome = await runAnalysisWithContinuation({
      mode: "revalidate",
      applicationId: "app-1",
      invalidationReason: "document_replaced",
      onProgress: (p) => progressEvents.push(p),
      client: {
        async revalidateApplication(params) {
          calls.push({ kind: "revalidate", payload: params });
          return makePartial(2);
        },
        async analyzeApplication(params) {
          calls.push({ kind: "analyze", payload: params });
          return calls.length === 2 ? makePartial(1) : COMPLETED;
        },
      },
    });

    assert.equal(outcome.completed, true);
    assert.equal(outcome.attempts, 3);
    assert.equal(calls.length, 3);
    assert.deepEqual(calls[0], {
      kind: "revalidate",
      payload: {
        applicationId: "app-1",
        invalidationReason: "document_replaced",
      },
    });
    assert.deepEqual(calls[1], {
      kind: "analyze",
      payload: { applicationId: "app-1", forceReextract: false },
    });
    assert.equal(progressEvents.length, 2);
    assert.equal(progressEvents[0].completedDocuments, 1);
    assert.equal(progressEvents[1].completedDocuments, 2);
  });

  it("stops safely when maxAttempts is reached without treating 202 as complete", async () => {
    const outcome = await runAnalysisWithContinuation({
      mode: "analyze",
      applicationId: "app-1",
      maxAttempts: 2,
      client: {
        async analyzeApplication() {
          return makePartial(2);
        },
        async revalidateApplication() {
          throw new Error("unexpected");
        },
      },
    });

    assert.equal(outcome.completed, false);
    if (!outcome.completed) {
      assert.equal(outcome.attempts, 2);
      assert.equal(outcome.reason, "no_progress");
    }
  });

  it("stops with max_attempts when progress continues but hits cap", async () => {
    let rem = 4;
    const outcome = await runAnalysisWithContinuation({
      mode: "analyze",
      applicationId: "app-1",
      maxAttempts: 2,
      client: {
        async analyzeApplication() {
          rem -= 1;
          return makePartial(rem);
        },
        async revalidateApplication() {
          throw new Error("unexpected");
        },
      },
    });

    assert.equal(outcome.completed, false);
    if (!outcome.completed) {
      assert.equal(outcome.reason, "max_attempts");
    }
  });

  it("propagates EdgeFunctionError (e.g. 429) without swallowing", async () => {
    await assert.rejects(
      () =>
        runAnalysisWithContinuation({
          mode: "analyze",
          applicationId: "app-1",
          client: {
            async analyzeApplication() {
              throw new EdgeFunctionError(429, {
                code: "RATE_LIMITED",
                message: "Too many requests",
                details: { retryAfterSeconds: 18 },
              });
            },
            async revalidateApplication() {
              throw new Error("unexpected");
            },
          },
        }),
      (err: unknown) =>
        err instanceof EdgeFunctionError && err.status === 429,
    );
  });
});
