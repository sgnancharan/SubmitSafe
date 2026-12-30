import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { EdgeFunctionError } from "../api/edge-client";
import { formatOperationErrorFeedback } from "./operation-feedback";

describe("formatOperationErrorFeedback", () => {
  it("maps concurrency and deletion codes cleanly", () => {
    const busy = formatOperationErrorFeedback(
      new EdgeFunctionError(409, { code: "ANALYSIS_IN_PROGRESS", message: "busy" }),
    );
    assert.equal(busy.tone, "info");
    assert.match(busy.message, /already in progress/i);

    const del = formatOperationErrorFeedback(
      new EdgeFunctionError(409, { code: "DOCUMENT_DELETING", message: "deleting" }),
    );
    assert.match(del.title, /Deletion in progress/i);

    const rev = formatOperationErrorFeedback(
      new EdgeFunctionError(422, { code: "REVALIDATION_REQUIRED", message: "locked" }),
    );
    assert.match(rev.title, /Revalidation required/i);
  });

  it("handles HTTP 429 with server-supplied retry info and without fake countdowns when absent", () => {
    const withHint = formatOperationErrorFeedback(
      new EdgeFunctionError(429, {
        code: "RATE_LIMITED",
        message: "rate",
        details: { retryAfterSeconds: 20 },
      }),
    );
    assert.equal(withHint.tone, "warn");
    assert.match(withHint.message, /20 seconds/);

    const withoutHint = formatOperationErrorFeedback(
      new EdgeFunctionError(429, { code: "RATE_LIMITED", message: "rate" }),
    );
    assert.doesNotMatch(withoutHint.message, /\d+ second/);
  });

  it("handles auth expiration and network failures safely", () => {
    const auth = formatOperationErrorFeedback(
      new EdgeFunctionError(401, { code: "UNAUTHORIZED", message: "unauth" }),
    );
    assert.match(auth.title, /Session expired/i);

    const net = formatOperationErrorFeedback(new TypeError("Failed to fetch"));
    assert.match(net.title, /Connection interrupted/i);
    assert.equal(net.persistent, true);
  });
});
