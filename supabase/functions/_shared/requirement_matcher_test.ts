import {
  AUTHENTICITY_LIMITATION_NOTE,
  type MatchableDocument,
  type MatchableRequirement,
  matchDocumentsToRequirements,
  matchDocumentToRequirement,
} from "./requirement_matcher.ts";

function assert(condition: boolean, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const TODAY = "2026-12-30";

function makeDoc(
  overrides: Partial<MatchableDocument> = {},
): MatchableDocument {
  return {
    id: overrides.id ?? "doc-1",
    documentType: overrides.documentType ?? "marksheet",
    documentSubtype: overrides.documentSubtype ?? null,
    classificationConfidence: overrides.classificationConfidence ?? 0.94,
    needsUserConfirmation: overrides.needsUserConfirmation ?? false,
    mimeType: overrides.mimeType ?? "application/pdf",
    processingStatus: overrides.processingStatus ?? "extracted",
    extractionStatus: overrides.extractionStatus ?? "succeeded",
    qualityStatus: overrides.qualityStatus ?? "ok",
    qualityIssues: overrides.qualityIssues ?? [],
    extractedFields: overrides.extractedFields ?? {},
  };
}

function makeReq(
  overrides: Partial<MatchableRequirement> = {},
): MatchableRequirement {
  return {
    id: overrides.id ?? "req-1",
    code: overrides.code ?? "class_12_marks_statement",
    title: overrides.title ?? "CBSE Class 12 Marks Statement Cum Certificate",
    description: overrides.description ??
      "Official senior school marks statement issued by CBSE.",
    requiredDocumentType: overrides.requiredDocumentType ?? "marksheet",
    isMandatory: overrides.isMandatory ?? true,
    requirementScope: overrides.requirementScope ?? "required_for_all",
    status: overrides.status ?? "confirmed",
    issuingAuthority: overrides.issuingAuthority ?? "CBSE",
    acceptedFormats: overrides.acceptedFormats ??
      ["application/pdf", "image/jpeg"],
  };
}

Deno.test("matches CBSE Class 12 Marks Statement Cum Certificate accurately and marks verified", () => {
  const doc = makeDoc({
    documentType: "marksheet",
    documentSubtype: "cbse_class_12_marks_statement_cum_certificate",
    extractedFields: {
      applicantName: "Aarav Sharma",
      documentTitle: "Marks Statement Cum Certificate",
      examinationOrQualification:
        "Senior School Certificate Examination Class XII",
      issuerName: "Central Board of Secondary Education",
    },
  });
  const res = matchDocumentToRequirement(doc, makeReq(), { todayIso: TODAY });
  assert(
    res.matchStatus === "MATCHED",
    `Expected MATCHED, got ${res.matchStatus}`,
  );
  assert(
    res.lifecycleStage === "verified",
    `Expected verified, got ${res.lifecycleStage}`,
  );
  assert(
    res.matchedSignals.some((s) => /cbse/i.test(s)),
    "Expected CBSE issuer abbreviation match signal",
  );
});

Deno.test("rejects Class 10 marksheet for Class 12 requirement", () => {
  const doc = makeDoc({
    documentType: "marksheet",
    documentSubtype: "class_10_marksheet",
    extractedFields: {
      documentTitle: "Secondary School Examination Class 10 Marksheet",
      issuerName: "CBSE",
    },
  });
  const res = matchDocumentToRequirement(doc, makeReq(), { todayIso: TODAY });
  assert(
    res.matchStatus === "NOT_MATCHED",
    `Expected NOT_MATCHED, got ${res.matchStatus}`,
  );
  assert(res.lifecycleStage === "checked", "Must be checked, never verified");
});

Deno.test("prevents generic academic_transcript from blindly satisfying specific certificate requirements", () => {
  const doc = makeDoc({
    documentType: "academic_transcript",
    extractedFields: {
      documentTitle: "Academic Record",
      issuerName: "State Board",
    },
  });
  const req = makeReq({
    requiredDocumentType: "academic_transcript",
    title: "Class 12 Marks Statement Cum Certificate",
    issuingAuthority: null,
  });
  const res = matchDocumentToRequirement(doc, req, { todayIso: TODAY });
  assert(
    res.matchStatus === "NEEDS_USER_CONFIRMATION",
    `Expected NEEDS_USER_CONFIRMATION, got ${res.matchStatus}`,
  );
  assert(
    res.lifecycleStage !== "verified",
    "Generic transcript must not auto-verify",
  );
});

Deno.test("uploaded-only document stays at uploaded stage and never counts as verified", () => {
  const doc = makeDoc({
    documentType: "unknown",
    processingStatus: "uploaded",
    extractionStatus: "none",
  });
  const { readiness, matches } = matchDocumentsToRequirements({
    documents: [doc],
    requirements: [makeReq()],
    todayIso: TODAY,
  });
  assert(matches[0].lifecycleStage === "uploaded", "Expected uploaded stage");
  assert(readiness.uploadedOnlyCount === 1, "Expected uploadedOnlyCount = 1");
  assert(readiness.satisfiedMandatory === 0, "Uploaded-only must not satisfy");
  assert(readiness.readinessPercentage === 0, "Expected 0% readiness");
});

Deno.test("supports one document satisfying multiple compatible requirements without double-counting", () => {
  const doc = makeDoc({
    documentType: "marksheet",
    documentSubtype: "cbse_class_12_marks_statement_cum_certificate",
    extractedFields: {
      applicantName: "Aarav Sharma",
      documentTitle: "Class 12 Marks Statement Cum Certificate",
      issuerName: "CBSE",
    },
  });
  const req1 = makeReq({ id: "req-1", code: "class_12_marks" });
  const req2 = makeReq({
    id: "req-2",
    code: "senior_secondary_proof",
    title: "Class 12 Qualification Proof",
    issuingAuthority: "CBSE",
  });
  const optionalReq = makeReq({
    id: "req-3",
    code: "extra_letter",
    title: "Optional Recommendation Letter",
    requiredDocumentType: "recommendation_letter",
    isMandatory: false,
    requirementScope: "optional",
    issuingAuthority: null,
  });

  const { readiness, matches } = matchDocumentsToRequirements({
    documents: [doc],
    requirements: [req1, req2, optionalReq],
    todayIso: TODAY,
  });
  assert(
    matches.filter((m) => m.matchStatus === "MATCHED").length === 2,
    "Same doc should match both compatible requirements",
  );
  assert(
    readiness.totalMandatory === 2,
    "Optional must not enter mandatory denominator",
  );
  assert(readiness.satisfiedMandatory === 2, "Both mandatory satisfied");
  assert(
    readiness.readinessPercentage === 100,
    "Missing optional must not reduce readiness",
  );
  assert(
    readiness.authenticityLimitation === AUTHENTICITY_LIMITATION_NOTE,
    "Must always include authenticity limitation disclaimer",
  );
});

Deno.test("flags expired, incomplete, low-confidence, and mismatched-name documents honestly", () => {
  const expiredDoc = makeDoc({
    id: "d-exp",
    documentType: "income_certificate",
    extractedFields: {
      documentTitle: "Income Certificate",
      expiryDate: "2025-01-01",
    },
  });
  const incomeReq = makeReq({
    id: "r-inc",
    code: "income_certificate",
    title: "Income Certificate",
    description: "Official annual family income certificate.",
    requiredDocumentType: "income_certificate",
    issuingAuthority: null,
  });
  assert(
    matchDocumentToRequirement(expiredDoc, incomeReq, { todayIso: TODAY })
      .matchStatus === "NEEDS_REVIEW",
    "Expired document must require review",
  );

  const incompleteDoc = makeDoc({
    id: "d-incomplete",
    documentType: "income_certificate",
    extractedFields: {
      documentTitle: "Income Certificate",
      appearsIncomplete: true,
    },
  });
  assert(
    matchDocumentToRequirement(incompleteDoc, incomeReq, { todayIso: TODAY })
      .matchStatus === "NEEDS_REVIEW",
    "Incomplete/missing-page document must require review",
  );

  const lowConfDoc = makeDoc({
    id: "d-low",
    documentType: "income_certificate",
    classificationConfidence: 0.45,
    extractedFields: { documentTitle: "Income Certificate" },
  });
  assert(
    matchDocumentToRequirement(lowConfDoc, incomeReq, { todayIso: TODAY })
      .matchStatus === "NEEDS_USER_CONFIRMATION",
    "Low confidence must ask user confirmation",
  );

  const nameMismatchDoc = makeDoc({
    id: "d-name",
    documentType: "income_certificate",
    extractedFields: {
      documentTitle: "Income Certificate",
      applicantName: "Rohan Verma",
    },
  });
  assert(
    matchDocumentToRequirement(nameMismatchDoc, incomeReq, {
      todayIso: TODAY,
      referenceApplicantNames: ["Aarav Sharma"],
    }).matchStatus === "NEEDS_REVIEW",
    "Name discrepancy must require review",
  );
});

Deno.test("handles intentional repeated uploads without dropping records", () => {
  const docA = makeDoc({
    id: "doc-copy-1",
    documentType: "income_certificate",
    extractedFields: { documentTitle: "Income Certificate" },
  });
  const docB = makeDoc({
    id: "doc-copy-2",
    documentType: "income_certificate",
    extractedFields: { documentTitle: "Income Certificate" },
  });
  const incomeReq = makeReq({
    id: "r-inc",
    code: "income_certificate",
    title: "Income Certificate",
    description: "Official annual family income certificate.",
    requiredDocumentType: "income_certificate",
    issuingAuthority: null,
  });

  const { matches, readiness } = matchDocumentsToRequirements({
    documents: [docA, docB],
    requirements: [incomeReq],
    todayIso: TODAY,
  });
  assert(
    matches.length === 2,
    "Both repeated uploads must be preserved in matches",
  );
  assert(
    readiness.satisfiedMandatory === 1,
    "Requirement must only be counted once",
  );
});
