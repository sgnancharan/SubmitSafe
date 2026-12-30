import { computeDeterministicReadinessScore } from "./scoring.ts";
import type { VerificationRuleSummary } from "./verification_rules.ts";

function assert(condition: boolean, message: string): asserts condition {
  if (!condition) {
    throw new Error(message);
  }
}

Deno.test("computeDeterministicReadinessScore is reproducible and awards 100 for complete valid matching application", () => {
  const metrics: VerificationRuleSummary = {
    totalRequirements: 2,
    satisfiedRequirements: 2,
    extractedDocumentCount: 2,
    documentsWithApplicantName: 2,
    expiredCount: 0,
    unreadableErrorCount: 0,
    unreadableWarningCount: 0,
    dateInconsistencyCount: 0,
    requirementViolationCount: 0,
    nameMismatchCount: 0,
  };

  const first = computeDeterministicReadinessScore(metrics);
  const second = computeDeterministicReadinessScore(metrics);

  assert(
    JSON.stringify(first) === JSON.stringify(second),
    "Score output must be strictly reproducible for identical inputs",
  );
  assert(first.total === 100, `Expected 100, got ${first.total}`);
  assert(first.max === 100, "Expected max 100");
});

Deno.test("computeDeterministicReadinessScore scores missing/insufficient evidence conservatively", () => {
  const emptyMetrics: VerificationRuleSummary = {
    totalRequirements: 2,
    satisfiedRequirements: 0,
    extractedDocumentCount: 0,
    documentsWithApplicantName: 0,
    expiredCount: 0,
    unreadableErrorCount: 0,
    unreadableWarningCount: 0,
    dateInconsistencyCount: 0,
    requirementViolationCount: 0,
    nameMismatchCount: 0,
  };

  const zeroScore = computeDeterministicReadinessScore(emptyMetrics);
  assert(
    zeroScore.total === 0,
    `Expected 0 for no extracted docs, got ${zeroScore.total}`,
  );

  const singleDocScore = computeDeterministicReadinessScore({
    ...emptyMetrics,
    satisfiedRequirements: 1,
    extractedDocumentCount: 1,
    documentsWithApplicantName: 1,
  });
  const consistency = singleDocScore.components.find((c) =>
    c.key === "consistency"
  );
  assert(
    consistency?.score === 15,
    "Expected partial 15/30 consistency for single-doc identity",
  );
});
