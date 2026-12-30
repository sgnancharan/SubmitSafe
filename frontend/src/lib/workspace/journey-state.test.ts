import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { deriveApplicationJourney } from "./journey-state";

describe("deriveApplicationJourney", () => {
  it("stays in prepare when confirmed rules are missing or required files are absent", () => {
    const noRules = deriveApplicationJourney({
      totalConfirmed: 0,
      missingRequiredCount: 0,
      hasAnyCompletedRun: false,
      isRunStale: false,
      overallReadiness: null,
      unresolvedBlockingCount: 0,
    });
    assert.equal(noRules.currentStage, "prepare");

    const missingFile = deriveApplicationJourney({
      totalConfirmed: 4,
      missingRequiredCount: 1,
      hasAnyCompletedRun: true,
      isRunStale: false,
      overallReadiness: "needs_attention",
      unresolvedBlockingCount: 1,
    });
    assert.equal(missingFile.currentStage, "prepare");
  });

  it("moves to verify when documents are uploaded without a completed run (never false ready)", () => {
    const res = deriveApplicationJourney({
      totalConfirmed: 3,
      missingRequiredCount: 0,
      hasAnyCompletedRun: false,
      isRunStale: false,
      overallReadiness: null,
      unresolvedBlockingCount: 0,
    });
    assert.equal(res.currentStage, "verify");
    assert.equal(res.steps[0].state, "done");
    assert.equal(res.steps[3].state, "upcoming");
  });

  it("moves to correct when run is stale or blocking findings remain unresolved", () => {
    const stale = deriveApplicationJourney({
      totalConfirmed: 3,
      missingRequiredCount: 0,
      hasAnyCompletedRun: true,
      isRunStale: true,
      overallReadiness: "ready",
      unresolvedBlockingCount: 0,
    });
    assert.equal(stale.currentStage, "correct");

    const blocking = deriveApplicationJourney({
      totalConfirmed: 3,
      missingRequiredCount: 0,
      hasAnyCompletedRun: true,
      isRunStale: false,
      overallReadiness: "needs_attention",
      unresolvedBlockingCount: 1,
    });
    assert.equal(blocking.currentStage, "correct");
  });

  it("reaches ready only on a non-stale passing run and skips correct gracefully", () => {
    const res = deriveApplicationJourney({
      totalConfirmed: 3,
      missingRequiredCount: 0,
      hasAnyCompletedRun: true,
      isRunStale: false,
      overallReadiness: "ready",
      unresolvedBlockingCount: 0,
    });
    assert.equal(res.currentStage, "ready");
    assert.equal(res.steps[2].state, "skipped");
    assert.equal(res.steps[3].state, "current");
  });
});
