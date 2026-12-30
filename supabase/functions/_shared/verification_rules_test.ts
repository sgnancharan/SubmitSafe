import { computeDeterministicReadinessScore } from "./scoring.ts";
import {
  type AuthoritativeRequirement,
  evaluateApplicationVerification,
  type VerifiableDocument,
} from "./verification_rules.ts";

function assert(condition: boolean, message: string): asserts condition {
  if (!condition) {
    throw new Error(message);
  }
}

const BASE_REQUIREMENTS: AuthoritativeRequirement[] = [
  {
    id: "req-passport",
    source: "application_requirement",
    code: "valid_passport",
    title: "Valid Passport",
    requiredDocumentType: "passport",
    validationRules: { mustBeUnexpired: true, requireNameMatch: true },
    status: "confirmed",
  },
  {
    id: "req-transcript",
    source: "application_requirement",
    code: "academic_transcript",
    title: "Official Academic Transcript",
    requiredDocumentType: "academic_transcript",
    validationRules: { maxAgeDays: 180, requireNameMatch: true },
    status: "confirmed",
  },
];

const TODAY = "2026-12-29";

Deno.test("complete matching multi-document application evaluates ready with 100/100 score", () => {
  const docs: VerifiableDocument[] = [
    {
      id: "doc-1",
      documentType: "passport",
      processingStatus: "extracted",
      uploadedAt: "2026-12-01T00:00:00Z",
      extractionStatus: "succeeded",
      qualityStatus: "ok",
      qualityIssues: [],
      extractedFields: {
        applicantName: "Alex Jordan Rivera",
        issueDate: "2022-01-10",
        expiryDate: "2032-01-10",
      },
    },
    {
      id: "doc-2",
      documentType: "academic_transcript",
      processingStatus: "extracted",
      uploadedAt: "2026-12-02T00:00:00Z",
      extractionStatus: "succeeded",
      qualityStatus: "ok",
      qualityIssues: [],
      extractedFields: {
        applicantName: "Alex Rivera",
        issueDate: "2026-11-15",
      },
    },
  ];

  const evalRes = evaluateApplicationVerification({
    requirements: BASE_REQUIREMENTS,
    documents: docs,
    todayIso: TODAY,
  });
  const score = computeDeterministicReadinessScore(evalRes.metrics);

  assert(
    evalRes.overallReadiness === "ready",
    `Expected ready, got ${evalRes.overallReadiness}`,
  );
  assert(
    evalRes.findings.length === 0,
    `Expected 0 findings, got ${evalRes.findings.length}`,
  );
  assert(score.total === 100, `Expected score 100, got ${score.total}`);
});

Deno.test("detects missing required documents and unconfirmed requirements are ignored", () => {
  const requirementsWithUnconfirmed: AuthoritativeRequirement[] = [
    ...BASE_REQUIREMENTS,
    {
      id: "req-unconfirmed",
      source: "application_requirement",
      code: "recommendation_letter",
      title: "Unconfirmed Recommendation Letter",
      requiredDocumentType: "recommendation_letter",
      validationRules: {},
      status: "proposed",
    },
  ];

  const docs: VerifiableDocument[] = [
    {
      id: "doc-1",
      documentType: "passport",
      processingStatus: "extracted",
      uploadedAt: "2026-12-01T00:00:00Z",
      extractionStatus: "succeeded",
      qualityStatus: "ok",
      qualityIssues: [],
      extractedFields: {
        applicantName: "Alex Rivera",
        expiryDate: "2030-05-01",
      },
    },
  ];

  const evalRes = evaluateApplicationVerification({
    requirements: requirementsWithUnconfirmed,
    documents: docs,
    todayIso: TODAY,
  });

  assert(
    evalRes.metrics.totalRequirements === 2,
    "Unconfirmed proposed requirement must be ignored",
  );
  assert(evalRes.overallReadiness === "incomplete", "Expected incomplete");
  assert(
    evalRes.findings.some((f) =>
      f.findingType === "missing_document" &&
      f.evidence.requiredDocumentType === "academic_transcript"
    ),
    "Expected missing academic_transcript finding",
  );
});

Deno.test("detects expired document, identity mismatch, and unreadable document", () => {
  const docs: VerifiableDocument[] = [
    {
      id: "doc-expired",
      documentType: "passport",
      processingStatus: "extracted",
      uploadedAt: "2026-12-01T00:00:00Z",
      extractionStatus: "succeeded",
      qualityStatus: "ok",
      qualityIssues: [],
      extractedFields: {
        applicantName: "Alex Rivera",
        issueDate: "2016-01-01",
        expiryDate: "2026-01-01",
      },
    },
    {
      id: "doc-mismatch",
      documentType: "academic_transcript",
      processingStatus: "extracted",
      uploadedAt: "2026-12-02T00:00:00Z",
      extractionStatus: "succeeded",
      qualityStatus: "ok",
      qualityIssues: [],
      extractedFields: {
        applicantName: "Jordan Smith",
        issueDate: "2026-12-01",
      },
    },
    {
      id: "doc-unreadable",
      documentType: "financial_statement",
      processingStatus: "extracted",
      uploadedAt: "2026-12-03T00:00:00Z",
      extractionStatus: "succeeded",
      qualityStatus: "unreadable",
      qualityIssues: ["Severe motion blur"],
      extractedFields: {},
    },
  ];

  const evalRes = evaluateApplicationVerification({
    requirements: BASE_REQUIREMENTS,
    documents: docs,
    todayIso: TODAY,
  });

  assert(evalRes.overallReadiness === "not_ready", "Expected not_ready");
  assert(
    evalRes.findings.some((f) => f.findingType === "expired_document"),
    "Expected expired_document finding",
  );
  assert(
    evalRes.findings.some((f) => f.findingType === "name_mismatch"),
    "Expected name_mismatch finding",
  );
  assert(
    evalRes.findings.some((f) => f.findingType === "unreadable_document"),
    "Expected unreadable_document finding",
  );
});
