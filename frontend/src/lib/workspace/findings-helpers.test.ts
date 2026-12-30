import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { VerificationFindingDto } from "../api/edge-client";
import {
  canManuallyResolveFinding,
  getAllowedManualReviewTransitions,
  groupFindingsBySeverity,
  isMigration0004MissingError,
} from "./findings-helpers";

function makeFinding(
  overrides: Partial<VerificationFindingDto>,
): VerificationFindingDto {
  return {
    id: "finding-1",
    verification_run_id: "run-1",
    document_id: null,
    requirement_template_id: null,
    finding_type: "requirement_not_met",
    severity: "error",
    description: "Sample finding",
    evidence: {},
    suggested_action: "Upload corrected file",
    user_review_status: "pending",
    created_at: "2026-12-29T00:00:00Z",
    ...overrides,
  };
}

describe("groupFindingsBySeverity", () => {
  it("groups findings into critical, error, warning, and info buckets", () => {
    const grouped = groupFindingsBySeverity([
      makeFinding({ id: "w1", severity: "warning" }),
      makeFinding({ id: "c1", severity: "critical" }),
      makeFinding({ id: "e1", severity: "error" }),
      makeFinding({ id: "i1", severity: "info" }),
    ]);

    assert.equal(grouped.critical.map((f) => f.id).join(","), "c1");
    assert.equal(grouped.error.map((f) => f.id).join(","), "e1");
    assert.equal(grouped.warning.map((f) => f.id).join(","), "w1");
    assert.equal(grouped.info.map((f) => f.id).join(","), "i1");
  });
});

describe("Smart Fix Center review status policy", () => {
  it("forbids manual resolution for error and critical findings", () => {
    assert.equal(
      canManuallyResolveFinding({
        severity: "critical",
        user_review_status: "pending",
      }),
      false,
    );
    assert.equal(
      canManuallyResolveFinding({
        severity: "error",
        user_review_status: "acknowledged",
      }),
      false,
    );

    const errorTransitions = getAllowedManualReviewTransitions({
      severity: "error",
      user_review_status: "pending",
    });
    assert.equal(errorTransitions.includes("resolved"), false);
    assert.deepEqual(errorTransitions, ["acknowledged", "dismissed"]);
  });

  it("allows manual resolution for warning and info findings not already resolved", () => {
    assert.equal(
      canManuallyResolveFinding({
        severity: "warning",
        user_review_status: "pending",
      }),
      true,
    );
    assert.equal(
      canManuallyResolveFinding({
        severity: "info",
        user_review_status: "acknowledged",
      }),
      true,
    );
    assert.equal(
      canManuallyResolveFinding({
        severity: "warning",
        user_review_status: "resolved",
      }),
      false,
    );

    const warningTransitions = getAllowedManualReviewTransitions({
      severity: "warning",
      user_review_status: "pending",
    });
    assert.equal(warningTransitions.includes("resolved"), true);
  });
});

describe("isMigration0004MissingError", () => {
  it("detects PostgREST and Postgres missing relation/column errors", () => {
    assert.equal(isMigration0004MissingError({ code: "42P01" }), true);
    assert.equal(isMigration0004MissingError({ code: "PGRST205" }), true);
    assert.equal(
      isMigration0004MissingError({
        message: "column verification_runs.readiness_score does not exist",
      }),
      true,
    );
    assert.equal(
      isMigration0004MissingError({ code: "23505", message: "duplicate key" }),
      false,
    );
    assert.equal(isMigration0004MissingError(null), false);
  });
});
