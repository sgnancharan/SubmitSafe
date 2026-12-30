import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  EdgeFunctionError,
  type VerificationFindingDto,
} from "../api/edge-client";
import {
  computeCheckSummary,
  deriveDisplayedReadiness,
  filterAndSortFindings,
  formatDocumentActionError,
  formatRevalidationError,
  maskSensitiveIdentifier,
  resolveCrossDocumentEvidence,
} from "./readiness-helpers";
import type { WorkspaceDocumentSummary } from "./server-queries";

const FINDING_ERR: VerificationFindingDto = {
  id: "f-err",
  verification_run_id: "run-1",
  document_id: "doc-2",
  requirement_template_id: null,
  finding_type: "name_mismatch",
  severity: "error",
  description: "Applicant name differs between ID and transcript.",
  evidence: {
    referenceDocumentId: "doc-1",
    mismatchedDocumentId: "doc-2",
    comparisonField: "applicantName",
  },
  suggested_action: "Verify spelling on your application draft.",
  user_review_status: "pending",
  created_at: "2026-12-30T08:00:00Z",
};

const FINDING_CRIT: VerificationFindingDto = {
  ...FINDING_ERR,
  id: "f-crit",
  finding_type: "missing_document",
  severity: "critical",
  document_id: null,
  evidence: {},
  description: "Missing confirmed identity document.",
};

const FINDING_WARN: VerificationFindingDto = {
  ...FINDING_ERR,
  id: "f-warn",
  finding_type: "unreadable_document",
  severity: "warning",
  evidence: {},
  description: "Scan appears blurry.",
};

const DOC_A: WorkspaceDocumentSummary = {
  id: "doc-1",
  application_id: "app-1",
  original_filename: "passport.pdf",
  storage_path: "u/a/1-passport.pdf",
  mime_type: "application/pdf",
  file_size: 200_000,
  document_type: "passport",
  processing_status: "extracted",
  uploaded_at: "2026-12-29T10:00:00Z",
  latest_extraction: {
    id: "e-1",
    extraction_status: "succeeded",
    extraction_model: "gemini-3.5-flash-lite",
    quality_status: "ok",
    quality_issues: [],
    fields: { applicantName: "Aarav Kumar Deshmukh", dateOfBirth: "2004-08-14" },
    created_at: "2026-12-29T10:01:00Z",
  },
};

const DOC_B: WorkspaceDocumentSummary = {
  ...DOC_A,
  id: "doc-2",
  original_filename: "transcript.pdf",
  document_type: "academic_transcript",
  latest_extraction: {
    ...DOC_A.latest_extraction!,
    id: "e-2",
    fields: { applicantName: "Aarav Deshmukh", dateOfBirth: "2004-08-14" },
  },
};

describe("deriveDisplayedReadiness", () => {
  it("never shows Ready when run is stale", () => {
    const res = deriveDisplayedReadiness(
      { overall_readiness: "ready", is_stale: true },
      [],
    );
    assert.equal(res.label, "Stale — revalidate");
    assert.equal(res.tone, "warn");
    assert.equal(res.blockedByIssues, true);
  });

  it("downgrades Ready when unresolved critical or error finding exists", () => {
    const res = deriveDisplayedReadiness(
      { overall_readiness: "ready", is_stale: false },
      [FINDING_ERR],
    );
    assert.equal(res.label, "Needs attention");
    assert.equal(res.tone, "err");
  });

  it("allows Ready when non-stale and no unresolved blocking findings", () => {
    const res = deriveDisplayedReadiness(
      { overall_readiness: "ready", is_stale: false },
      [{ ...FINDING_ERR, user_review_status: "resolved" }],
    );
    assert.equal(res.label, "Ready");
    assert.equal(res.tone, "ok");
  });
});

describe("computeCheckSummary", () => {
  it("counts failed, warning, unverified, and missing accurately and zeroes passed docs when stale", () => {
    const counts = computeCheckSummary({
      run: { is_stale: true },
      findings: [FINDING_CRIT, FINDING_ERR, FINDING_WARN],
    });
    assert.equal(counts.failedChecks, 2);
    assert.equal(counts.warningChecks, 1);
    assert.equal(counts.unverifiedChecks, 1);
    assert.equal(counts.missingDocs, 1);
    assert.equal(counts.passedDocs, 0);
  });
});

describe("resolveCrossDocumentEvidence", () => {
  it("maps actual extracted applicantName values without inventing content", () => {
    const ev = resolveCrossDocumentEvidence(FINDING_ERR, [DOC_A, DOC_B]);
    assert.ok(ev);
    assert.equal(ev.referenceDocumentName, "passport.pdf");
    assert.equal(ev.referenceValue, "Aarav Kumar Deshmukh");
    assert.equal(ev.mismatchedDocumentName, "transcript.pdf");
    assert.equal(ev.mismatchedValue, "Aarav Deshmukh");
  });

  it("returns null for non-comparison finding types", () => {
    assert.equal(resolveCrossDocumentEvidence(FINDING_CRIT, [DOC_A, DOC_B]), null);
  });
});

describe("formatRevalidationError", () => {
  it("maps backend concurrency and partial-analysis codes clearly", () => {
    const inProg = formatRevalidationError(
      new EdgeFunctionError(409, {
        code: "ANALYSIS_IN_PROGRESS",
        message: "Busy",
        details: { lockExpiresAt: "2026-12-30T12:10:00Z" },
      }),
    );
    assert.equal(inProg.retryable, true);
    assert.equal(inProg.title, "Analysis already in progress");

    for (const code of [
      "ANALYSIS_LOCK_LOST",
      "EXTRACTION_IN_PROGRESS",
      "EXTRACTION_LOCK_LOST",
      "PARTIAL_ANALYSIS_NOT_SUPPORTED",
    ]) {
      const mapped = formatRevalidationError(
        new EdgeFunctionError(code === "PARTIAL_ANALYSIS_NOT_SUPPORTED" ? 400 : 409, {
          code,
          message: code,
        }),
      );
      assert.ok(mapped.title.length > 0);
      assert.ok(mapped.message.length > 0);
    }

    const unconfirmed = formatRevalidationError(
      new EdgeFunctionError(422, {
        code: "UNCONFIRMED_REQUIREMENTS",
        message: "Confirm first",
      }),
    );
    assert.equal(unconfirmed.title, "Unconfirmed requirements pending");
    assert.equal(unconfirmed.retryable, false);

    const rate = formatRevalidationError(
      new EdgeFunctionError(429, {
        code: "RATE_LIMITED",
        message: "Slow down",
        details: { retryAfterSeconds: 22 },
      }),
    );
    assert.equal(rate.retryable, true);
    assert.match(rate.message, /22 seconds/);

    const spoof = formatRevalidationError(
      new EdgeFunctionError(415, {
        code: "UNSUPPORTED_MEDIA_TYPE",
        message: "Mismatch",
      }),
    );
    assert.equal(spoof.retryable, false);

    for (const code of [
      "DOCUMENT_DELETING",
      "DELETION_IN_PROGRESS",
      "DELETION_LOCK_LOST",
      "STORAGE_CLEANUP_PENDING",
      "STORAGE_CLEANUP_FAILED",
      "RATE_LIMIT_UNAVAILABLE",
    ]) {
      const mapped = formatRevalidationError(
        new EdgeFunctionError(code.startsWith("STORAGE_") || code.startsWith("RATE_") ? 503 : 409, {
          code,
          message: code,
        }),
      );
      assert.equal(mapped.retryable, true, `Expected ${code} retryable`);
      assert.notEqual(mapped.title, "Verification could not complete");
    }
  });
});

describe("formatDocumentActionError", () => {
  it("keeps local upload/validation errors distinct from Edge verification errors", () => {
    const localReplace = formatDocumentActionError(
      new Error("File exceeds the 15 MiB Edge processing limit."),
      "replace",
    );
    assert.equal(localReplace.title, "Document replacement failed");
    assert.equal(localReplace.retryable, false);
    assert.match(localReplace.message, /15 MiB/);

    const localDelete = formatDocumentActionError(
      new Error("Network dropped"),
      "delete",
    );
    assert.equal(localDelete.title, "Document deletion failed");
    assert.equal(localDelete.retryable, false);

    const edgeSpoof = formatDocumentActionError(
      new EdgeFunctionError(415, {
        code: "UNSUPPORTED_MEDIA_TYPE",
        message: "Signature mismatch",
      }),
      "extract",
    );
    assert.equal(edgeSpoof.title, "Invalid or mismatched file format");
    assert.equal(edgeSpoof.retryable, false);
  });
});

describe("filterAndSortFindings & maskSensitiveIdentifier", () => {
  it("sorts findings strictly critical -> error -> warning -> info and filters properly", () => {
    const sorted = filterAndSortFindings(
      [FINDING_WARN, FINDING_ERR, FINDING_CRIT],
      { query: "", severityFilter: "all", statusFilter: "open" },
    );
    assert.deepEqual(
      sorted.map((f) => f.id),
      ["f-crit", "f-err", "f-warn"],
    );

    const filtered = filterAndSortFindings(
      [FINDING_WARN, FINDING_ERR, FINDING_CRIT],
      { query: "blurry", severityFilter: "warning", statusFilter: "open" },
    );
    assert.deepEqual(
      filtered.map((f) => f.id),
      ["f-warn"],
    );
  });

  it("masks long identifiers cleanly", () => {
    assert.equal(maskSensitiveIdentifier("AB12345678"), "••••••5678");
    assert.equal(maskSensitiveIdentifier("1234"), "1234");
  });
});
