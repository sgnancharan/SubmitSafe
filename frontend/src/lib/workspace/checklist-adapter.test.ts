import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildChecklistViewModel,
  formatAcceptedFormats,
  resolveNameMismatchComparison,
  type ApplicationRequirementInput,
  type SystemRequirementInput,
} from "./checklist-adapter";
import type { VerificationFindingDto } from "../api/edge-client";
import type {
  VerificationRunSummary,
  WorkspaceDocumentSummary,
} from "./server-queries";

const SYS_TPL: SystemRequirementInput = {
  id: "tpl-1",
  application_type_id: "type-1",
  code: "identity_proof",
  title: "Identity proof",
  description: "Confirms legal identity.",
  required_document_type: "national_id",
  validation_rules: { mustBeUnexpired: true, requireNameMatch: true },
  source_reference: "https://example.gov/identity-guidelines",
  source_verified_at: "2026-12-20T00:00:00Z",
};

const DOC_READY: WorkspaceDocumentSummary = {
  id: "doc-1",
  application_id: "app-1",
  original_filename: "id_card.pdf",
  storage_path: "u1/app-1/abc-id_card.pdf",
  mime_type: "application/pdf",
  file_size: 400_000,
  document_type: "national_id",
  processing_status: "extracted",
  uploaded_at: "2026-12-29T10:00:00Z",
  latest_extraction: {
    id: "ext-1",
    extraction_status: "succeeded",
    extraction_model: "gemini-3.5-flash-lite",
    quality_status: "ok",
    quality_issues: [],
    fields: { applicantName: "Aarav Kumar Deshmukh" },
    created_at: "2026-12-29T10:01:00Z",
  },
};

const FRESH_RUN: VerificationRunSummary = {
  id: "run-1",
  application_id: "app-1",
  status: "completed",
  overall_readiness: "ready",
  readiness_score: 100,
  score_breakdown: null,
  is_stale: false,
  invalidated_at: null,
  summary: "Score 100/100",
  created_at: "2026-12-29T10:05:00Z",
  completed_at: "2026-12-29T10:05:00Z",
};

describe("buildChecklistViewModel", () => {
  it("marks extracted document without findings on a fresh completed run as ready", () => {
    const vm = buildChecklistViewModel({
      systemTemplates: [SYS_TPL],
      applicationRequirements: [],
      documents: [DOC_READY],
      verificationRuns: [FRESH_RUN],
      latestFindings: [],
    });

    assert.equal(vm.totalConfirmed, 1);
    assert.equal(vm.readyConfirmed, 1);
    assert.equal(vm.confirmedItems[0].status, "ready");
    assert.equal(vm.confirmedItems[0].provenance, "verified_official");
    assert.equal(vm.confirmedItems[0].officialSourceVerified, true);
    assert.equal(vm.confirmedItems[0].mandatoryStatus, "unspecified");
  });

  it("never marks uploaded-only or stale-run documents as ready", () => {
    const staleRun: VerificationRunSummary = { ...FRESH_RUN, is_stale: true };
    const vm = buildChecklistViewModel({
      systemTemplates: [SYS_TPL],
      applicationRequirements: [],
      documents: [DOC_READY],
      verificationRuns: [staleRun],
      latestFindings: [],
    });
    assert.equal(vm.confirmedItems[0].status, "uploaded");
    assert.equal(vm.readyConfirmed, 0);
  });

  it("separates starter_unverified templates from confirmed requirements", () => {
    const starterTpl: SystemRequirementInput = {
      ...SYS_TPL,
      id: "tpl-starter",
      code: "starter_income",
      title: "Income certificate (starter)",
      required_document_type: "income_certificate",
      source_verified_at: null,
      provenance_status: "starter_unverified",
      is_mandatory: true,
      obtain_instructions: "Request from the local revenue office.",
      accepted_formats: ["application/pdf", "image/jpeg"],
      validity_guidance: "Check closing date cutoff on official portal.",
      official_source_url: "https://unverified.example.org/income",
    };

    const vm = buildChecklistViewModel({
      systemTemplates: [SYS_TPL, starterTpl],
      applicationRequirements: [],
      documents: [],
      verificationRuns: [],
      latestFindings: [],
    });

    assert.equal(vm.totalConfirmed, 1);
    assert.equal(vm.starterGuidanceItems.length, 1);
    const starter = vm.starterGuidanceItems[0];
    assert.equal(starter.provenance, "starter_unverified");
    assert.equal(starter.mandatoryStatus, "required");
    assert.equal(starter.officialSourceVerified, false);
    assert.equal(
      starter.obtainInstructions,
      "Request from the local revenue office.",
    );
    assert.deepEqual(starter.acceptedFormats, [
      "application/pdf",
      "image/jpeg",
    ]);
  });

  it("enforces migration 0008 verified_official invariants for templates and requirements", () => {
    const tplMissingVerifiedAt: SystemRequirementInput = {
      ...SYS_TPL,
      id: "tpl-no-ts",
      code: "lang_cert",
      required_document_type: "language_certificate",
      is_mandatory: false,
      provenance_status: "verified_official",
      official_source_url: "https://official.example.gov/lang",
      source_verified_at: null,
    };
    const reqVerifiedOfficial: ApplicationRequirementInput = {
      id: "req-v1",
      application_id: "app-1",
      source_document_id: null,
      code: "transcript_verified",
      title: "Transcript",
      description: "Official transcript.",
      required_document_type: "academic_transcript",
      validation_rules: {},
      source_reference: null,
      official_source_url: "https://official.example.gov/transcript",
      status: "confirmed",
      provenance_status: "verified_official",
      is_mandatory: true,
      confirmed_at: "2026-12-29T10:00:00Z",
      created_at: "2026-12-29T10:00:00Z",
      updated_at: "2026-12-29T10:00:00Z",
    };

    const vm = buildChecklistViewModel({
      systemTemplates: [tplMissingVerifiedAt],
      applicationRequirements: [reqVerifiedOfficial],
      documents: [],
      verificationRuns: [],
      latestFindings: [],
    });

    assert.equal(vm.confirmedItems[0].mandatoryStatus, "optional");
    assert.equal(vm.confirmedItems[0].officialSourceVerified, false);
    assert.equal(vm.confirmedItems[1].provenance, "verified_official");
    assert.equal(vm.confirmedItems[1].mandatoryStatus, "required");
    assert.equal(vm.confirmedItems[1].officialSourceVerified, true);
  });

  it("handles ai_proposed, user_confirmed, and rejected statuses cleanly", () => {
    const baseReq: ApplicationRequirementInput = {
      id: "req-p1",
      application_id: "app-1",
      source_document_id: null,
      code: "income_proof",
      title: "Income certificate",
      description: "Verifies household income.",
      required_document_type: "income_certificate",
      validation_rules: {},
      source_reference: "https://unverified.example.org/info",
      status: "proposed",
      provenance_status: "ai_proposed",
      confirmed_at: null,
      created_at: "2026-12-29T10:00:00Z",
      updated_at: "2026-12-29T10:00:00Z",
    };
    const confirmedReq: ApplicationRequirementInput = {
      ...baseReq,
      id: "req-c1",
      code: "confirmed_extra",
      status: "confirmed",
      provenance_status: "user_confirmed",
      confirmed_at: "2026-12-29T10:01:00Z",
    };
    const rejectedReq: ApplicationRequirementInput = {
      ...baseReq,
      id: "req-r1",
      code: "rejected_extra",
      status: "rejected",
      provenance_status: "rejected",
    };
    const unreadableDoc: WorkspaceDocumentSummary = {
      ...DOC_READY,
      latest_extraction: {
        ...DOC_READY.latest_extraction!,
        quality_status: "unreadable",
      },
    };
    const vm = buildChecklistViewModel({
      systemTemplates: [SYS_TPL],
      applicationRequirements: [baseReq, confirmedReq, rejectedReq],
      documents: [unreadableDoc],
      verificationRuns: [FRESH_RUN],
      latestFindings: [],
    });
    assert.equal(vm.confirmedItems[0].status, "unable_to_verify");
    assert.equal(vm.confirmedItems[1].provenance, "user_confirmed");
    assert.equal(vm.proposedItems.length, 1);
    assert.equal(vm.proposedItems[0].provenance, "ai_proposed");
    assert.equal(vm.proposedItems[0].officialSourceVerified, false);
    assert.equal(vm.excludedItems.length, 1);
    assert.equal(vm.excludedItems[0].provenance, "rejected");
  });

  it("safely deduplicates starter templates matching exact confirmed document type while preserving distinct ones", () => {
    const dupStarter: SystemRequirementInput = {
      ...SYS_TPL,
      id: "tpl-dup-income",
      code: "starter_income_dup",
      title: "Income certificate (starter copy)",
      required_document_type: "income_certificate",
      provenance_status: "starter_unverified",
      source_verified_at: null,
    };
    const distinctStarter: SystemRequirementInput = {
      ...SYS_TPL,
      id: "tpl-distinct-domicile",
      code: "starter_domicile",
      title: "Income certificate alternative", // similar title, different doc type — must NOT be suppressed
      required_document_type: "domicile_certificate",
      provenance_status: "starter_unverified",
      source_verified_at: null,
    };
    const confirmedIncome: ApplicationRequirementInput = {
      id: "req-inc-confirmed",
      application_id: "app-1",
      source_document_id: null,
      code: "income_confirmed",
      title: "Annual household income proof",
      description: "Confirmed requirement.",
      required_document_type: "income_certificate",
      validation_rules: {},
      source_reference: null,
      status: "confirmed",
      provenance_status: "user_confirmed",
      is_mandatory: true,
      confirmed_at: "2026-12-29T10:00:00Z",
      created_at: "2026-12-29T10:00:00Z",
      updated_at: "2026-12-29T10:00:00Z",
    };

    const vm = buildChecklistViewModel({
      systemTemplates: [dupStarter, distinctStarter],
      applicationRequirements: [confirmedIncome],
      documents: [DOC_READY],
      verificationRuns: [FRESH_RUN],
      latestFindings: [],
    });

    assert.equal(vm.suppressedStarterCount, 1);
    assert.equal(vm.starterGuidanceItems.length, 1);
    assert.equal(
      vm.starterGuidanceItems[0].requiredDocumentType,
      "domicile_certificate",
    );
    assert.equal(vm.confirmedMandatoryTotal, 1);
    assert.equal(vm.confirmedMandatoryUploaded, 0);
    assert.equal(vm.totalUploadedDocuments, 1);
    assert.equal(vm.verifiedDocumentsCount, 1);
  });
});

describe("formatAcceptedFormats", () => {
  it("formats MIME types into concise readable labels", () => {
    assert.deepEqual(
      formatAcceptedFormats([
        "application/pdf",
        "image/jpeg",
        "image/png",
        "image/webp",
      ]),
      ["PDF", "JPEG", "PNG", "WebP"],
    );
  });
});

describe("resolveNameMismatchComparison", () => {
  it("joins extracted applicantName values via finding evidence document IDs", () => {
    const otherDoc: WorkspaceDocumentSummary = {
      ...DOC_READY,
      id: "doc-2",
      original_filename: "transcript.pdf",
      document_type: "academic_transcript",
      latest_extraction: {
        ...DOC_READY.latest_extraction!,
        fields: { applicantName: "Aarav Verma" },
      },
    };
    const finding: VerificationFindingDto = {
      id: "f-1",
      verification_run_id: "run-1",
      document_id: "doc-2",
      requirement_template_id: null,
      finding_type: "name_mismatch",
      severity: "error",
      description: "Name mismatch",
      evidence: {
        referenceDocumentId: "doc-1",
        mismatchedDocumentId: "doc-2",
        comparisonField: "applicantName",
      },
      suggested_action: "Check spelling.",
      user_review_status: "pending",
      created_at: "2026-12-29T10:05:00Z",
    };

    const cmp = resolveNameMismatchComparison(finding, [DOC_READY, otherDoc]);
    assert.equal(cmp?.referenceApplicantName, "Aarav Kumar Deshmukh");
    assert.equal(cmp?.mismatchedApplicantName, "Aarav Verma");
  });
});

describe("matchDocumentForChecklistItem & checklist regression cases", () => {
  const CLASS_12_REQ: ApplicationRequirementInput = {
    id: "req-class-12",
    application_id: "app-1",
    source_document_id: null,
    code: "marks_statement_cum_certificate",
    title: "Marks Statement Cum Certificate",
    description: "Class 12 senior school marks statement cum certificate.",
    required_document_type: "marks_statement_cum_certificate",
    validation_rules: {},
    source_reference: null,
    status: "confirmed",
    provenance_status: "user_confirmed",
    is_mandatory: true,
    confirmed_at: "2026-12-29T10:00:00Z",
    created_at: "2026-12-29T10:00:00Z",
    updated_at: "2026-12-29T10:00:00Z",
  };

  it("matches a Class 12 marksheet to Marks Statement Cum Certificate as possible_match (never ready)", () => {
    const class12Doc: WorkspaceDocumentSummary = {
      ...DOC_READY,
      id: "doc-c12",
      original_filename: "12th Marksheet Charan.pdf",
      document_type: "marksheet",
      latest_extraction: {
        ...DOC_READY.latest_extraction!,
        fields: {
          documentTitle: "Senior School Certificate Examination",
          examinationOrQualification: "Class XII",
          issuerName: "CBSE",
        },
      },
    };

    const vm = buildChecklistViewModel({
      systemTemplates: [],
      applicationRequirements: [CLASS_12_REQ],
      documents: [class12Doc],
      verificationRuns: [FRESH_RUN],
      latestFindings: [],
    });

    assert.equal(vm.confirmedItems[0].matchedDocument?.id, "doc-c12");
    assert.equal(vm.confirmedItems[0].status, "possible_match");
    assert.equal(vm.readyConfirmed, 0);
  });

  it("strictly rejects a Class 10 marksheet for a Class 12 requirement", () => {
    const class10Doc: WorkspaceDocumentSummary = {
      ...DOC_READY,
      id: "doc-c10",
      original_filename: "10th_marksheet.pdf",
      document_type: "marksheet",
      latest_extraction: {
        ...DOC_READY.latest_extraction!,
        fields: {
          documentTitle: "Secondary School Examination",
          examinationOrQualification: "Class 10 (SSC)",
        },
      },
    };

    const vm = buildChecklistViewModel({
      systemTemplates: [],
      applicationRequirements: [CLASS_12_REQ],
      documents: [class10Doc],
      verificationRuns: [FRESH_RUN],
      latestFindings: [],
    });

    assert.equal(vm.confirmedItems[0].matchedDocument, null);
    assert.equal(vm.confirmedItems[0].status, "not_uploaded");
  });

  it("flags a generic academic_transcript as needs_review for a Class 12 requirement", () => {
    const transcriptDoc: WorkspaceDocumentSummary = {
      ...DOC_READY,
      id: "doc-tr",
      original_filename: "transcript.pdf",
      document_type: "academic_transcript",
      latest_extraction: {
        ...DOC_READY.latest_extraction!,
        fields: {
          documentTitle: "Academic Transcript",
        },
      },
    };

    const vm = buildChecklistViewModel({
      systemTemplates: [],
      applicationRequirements: [CLASS_12_REQ],
      documents: [transcriptDoc],
      verificationRuns: [FRESH_RUN],
      latestFindings: [],
    });

    assert.equal(vm.confirmedItems[0].matchedDocument?.id, "doc-tr");
    assert.equal(vm.confirmedItems[0].status, "needs_review");
    assert.equal(vm.readyConfirmed, 0);
  });

  it("excludes deleting and inactive (replaced) documents from active matching and counts", () => {
    const deletingDoc: WorkspaceDocumentSummary = {
      ...DOC_READY,
      id: "doc-del",
      document_type: "marks_statement_cum_certificate",
      processing_status: "deleting" as WorkspaceDocumentSummary["processing_status"],
    };
    const inactiveDoc = {
      ...DOC_READY,
      id: "doc-old",
      document_type: "marks_statement_cum_certificate",
      is_active: false,
    } as WorkspaceDocumentSummary;

    const vm = buildChecklistViewModel({
      systemTemplates: [],
      applicationRequirements: [CLASS_12_REQ],
      documents: [deletingDoc, inactiveDoc],
      verificationRuns: [FRESH_RUN],
      latestFindings: [],
    });

    assert.equal(vm.confirmedItems[0].matchedDocument, null);
    assert.equal(vm.confirmedItems[0].status, "not_uploaded");
    assert.equal(vm.totalUploadedDocuments, 0);
    assert.equal(vm.verifiedDocumentsCount, 0);
  });

  it("never matches unclassified (unknown) uploads by filename alone and tracks unclassifiedDocumentsCount", () => {
    const unclassified: WorkspaceDocumentSummary = {
      ...DOC_READY,
      id: "doc-unk",
      original_filename: "12th Marksheet Charan.pdf",
      document_type: "unknown",
      processing_status: "uploaded",
      latest_extraction: null,
    };

    const vm = buildChecklistViewModel({
      systemTemplates: [],
      applicationRequirements: [CLASS_12_REQ],
      documents: [unclassified],
      verificationRuns: [],
      latestFindings: [],
    });

    assert.equal(vm.confirmedItems[0].matchedDocument, null);
    assert.equal(vm.confirmedItems[0].status, "not_uploaded");
    assert.equal(vm.unclassifiedDocumentsCount, 1);
    assert.equal(vm.totalUploadedDocuments, 1);
  });

  it("does not double-count checklist items when intentional duplicate PDFs are uploaded", () => {
    const dup1: WorkspaceDocumentSummary = {
      ...DOC_READY,
      id: "doc-d1",
      original_filename: "12th Marksheet Charan.pdf",
      document_type: "marks_statement_cum_certificate",
    };
    const dup2: WorkspaceDocumentSummary = {
      ...DOC_READY,
      id: "doc-d2",
      original_filename: "12th Marksheet Charan.pdf",
      document_type: "marks_statement_cum_certificate",
    };

    const vm = buildChecklistViewModel({
      systemTemplates: [],
      applicationRequirements: [CLASS_12_REQ],
      documents: [dup1, dup2],
      verificationRuns: [FRESH_RUN],
      latestFindings: [],
    });

    assert.equal(vm.totalConfirmed, 1);
    assert.equal(vm.uploadedConfirmed, 1);
    assert.equal(vm.confirmedMandatoryTotal, 1);
    assert.equal(vm.confirmedMandatoryUploaded, 1);
    assert.equal(vm.totalUploadedDocuments, 2);
  });
});
