import type {
  FindingSeverity,
  FindingType,
  OverallReadiness,
} from "./types.ts";

export interface AuthoritativeRequirement {
  id: string;
  source: "application_requirement" | "system_template";
  code: string;
  title: string;
  requiredDocumentType: string;
  isMandatory?: boolean;
  acceptedFormats?: string[];
  validationRules: Record<string, unknown>;
  status?: "proposed" | "confirmed" | "rejected";
}

export interface VerifiableDocument {
  id: string;
  documentType: string;
  mimeType?: string;
  processingStatus: string;
  uploadedAt: string;
  extractionStatus: "pending" | "processing" | "succeeded" | "failed" | "none";
  qualityStatus: "ok" | "low_quality" | "unreadable";
  qualityIssues: string[];
  extractedFields: Record<string, unknown>;
}

export interface GeneratedFinding {
  documentId: string | null;
  requirementTemplateId: string | null;
  findingType: FindingType;
  severity: FindingSeverity;
  description: string;
  evidence: Record<string, unknown>;
  suggestedAction: string;
}

export interface VerificationRuleSummary {
  totalRequirements: number;
  satisfiedRequirements: number;
  extractedDocumentCount: number;
  documentsWithApplicantName: number;
  expiredCount: number;
  unreadableErrorCount: number;
  unreadableWarningCount: number;
  dateInconsistencyCount: number;
  requirementViolationCount: number;
  nameMismatchCount: number;
}

export interface VerificationEvaluationResult {
  overallReadiness: OverallReadiness;
  findings: GeneratedFinding[];
  metrics: VerificationRuleSummary;
}

function parseIsoDate(raw: unknown): string | null {
  if (typeof raw !== "string") {
    return null;
  }
  const trimmed = raw.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return null;
  }
  const parsed = Date.parse(`${trimmed}T00:00:00Z`);
  return Number.isFinite(parsed) ? trimmed : null;
}

function daysBetweenIso(earlierIso: string, laterIso: string): number {
  const ms = Date.parse(`${laterIso}T00:00:00Z`) -
    Date.parse(`${earlierIso}T00:00:00Z`);
  return Math.floor(ms / 86_400_000);
}

export function normalizeApplicantName(raw: unknown): string | null {
  if (typeof raw !== "string") {
    return null;
  }
  const cleaned = raw
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned.length >= 2 ? cleaned : null;
}

/**
 * Checks if two normalized names refer to the same person: exact match or all
 * tokens of the shorter name (e.g. first + last) appear in the longer name.
 */
export function areApplicantNamesConsistent(a: string, b: string): boolean {
  if (a === b) {
    return true;
  }
  const tokensA = a.split(" ").filter(Boolean);
  const tokensB = b.split(" ").filter(Boolean);
  if (tokensA.length === 0 || tokensB.length === 0) {
    return false;
  }

  const [shorter, longer] = tokensA.length <= tokensB.length
    ? [tokensA, new Set(tokensB)]
    : [tokensB, new Set(tokensA)];

  if (shorter.length < 2 && tokensA.length !== tokensB.length) {
    return false;
  }

  return shorter.every((token) => longer.has(token));
}

/**
 * Pure deterministic verification engine.
 * - Filters strictly to confirmed `application_requirements` and active `system_template` rules.
 * - Never relies on AI pass/fail verdicts.
 * - Accepts `todayIso` (`YYYY-MM-DD`) so results are 100% reproducible.
 */
export function evaluateApplicationVerification(params: {
  requirements: AuthoritativeRequirement[];
  documents: VerifiableDocument[];
  todayIso: string;
}): VerificationEvaluationResult {
  const todayIso = parseIsoDate(params.todayIso) ??
    new Date().toISOString().slice(0, 10);

  // Strictly exclude unconfirmed or rejected application requirements.
  const authoritativeReqs = params.requirements.filter((req) =>
    req.source === "system_template" || req.status === "confirmed"
  );

  const findings: GeneratedFinding[] = [];
  const docById = new Map<string, VerifiableDocument>();
  for (const doc of params.documents) {
    docById.set(doc.id, doc);
  }

  let unreadableErrorCount = 0;
  let unreadableWarningCount = 0;
  let expiredCount = 0;
  let dateInconsistencyCount = 0;
  let requirementViolationCount = 0;
  let nameMismatchCount = 0;

  const usableDocs: VerifiableDocument[] = [];

  for (const doc of params.documents) {
    if (doc.extractionStatus !== "succeeded") {
      unreadableErrorCount++;
      findings.push({
        documentId: doc.id,
        requirementTemplateId: null,
        findingType: "unreadable_document",
        severity: "error",
        description:
          "Document has not been successfully extracted and cannot satisfy checklist requirements.",
        evidence: {
          documentId: doc.id,
          extractionStatus: doc.extractionStatus,
          processingStatus: doc.processingStatus,
        },
        suggestedAction:
          "Re-run extraction or upload a clearer PDF/image version of this document.",
      });
      continue;
    }

    if (doc.qualityStatus === "unreadable") {
      unreadableErrorCount++;
      findings.push({
        documentId: doc.id,
        requirementTemplateId: null,
        findingType: "unreadable_document",
        severity: "error",
        description:
          "Document image or scan quality is unreadable and cannot be reliably verified.",
        evidence: {
          documentId: doc.id,
          qualityStatus: doc.qualityStatus,
          qualityIssues: doc.qualityIssues,
        },
        suggestedAction:
          "Replace this file with a higher-resolution, glare-free scan where all text and dates are sharp.",
      });
      continue;
    }

    if (doc.qualityStatus === "low_quality") {
      unreadableWarningCount++;
      findings.push({
        documentId: doc.id,
        requirementTemplateId: null,
        findingType: "unreadable_document",
        severity: "warning",
        description:
          "Document quality warnings detected; some fields may be difficult to read.",
        evidence: {
          documentId: doc.id,
          qualityStatus: doc.qualityStatus,
          qualityIssues: doc.qualityIssues,
        },
        suggestedAction:
          "Review extracted details carefully and consider replacing with a clearer scan before submission.",
      });
    }

    usableDocs.push(doc);

    const issueDate = parseIsoDate(doc.extractedFields.issueDate);
    const expiryDate = parseIsoDate(doc.extractedFields.expiryDate);

    if (issueDate && issueDate > todayIso) {
      dateInconsistencyCount++;
      findings.push({
        documentId: doc.id,
        requirementTemplateId: null,
        findingType: "date_inconsistency",
        severity: "error",
        description:
          "Document issue date is in the future relative to the evaluation date.",
        evidence: {
          documentId: doc.id,
          issueDate,
          evaluatedOn: todayIso,
        },
        suggestedAction:
          "Verify that the correct document was uploaded and replace it if the issue date is inaccurate.",
      });
    }

    if (issueDate && expiryDate && expiryDate < issueDate) {
      dateInconsistencyCount++;
      findings.push({
        documentId: doc.id,
        requirementTemplateId: null,
        findingType: "date_inconsistency",
        severity: "error",
        description: "Document expiry date precedes its issue date.",
        evidence: {
          documentId: doc.id,
          issueDate,
          expiryDate,
        },
        suggestedAction:
          "Upload a clear copy of the document so issue and expiry dates can be verified accurately.",
      });
    }
  }

  const mandatoryRequirements = authoritativeReqs.filter((r) =>
    r.isMandatory !== false
  );
  let satisfiedMandatoryRequirements = 0;
  let satisfiedOptionalRequirements = 0;

  for (const req of authoritativeReqs) {
    const isMandatory = req.isMandatory !== false;
    const templateId = req.source === "system_template" ? req.id : null;
    const matchingDocs = usableDocs.filter((d) =>
      d.documentType === req.requiredDocumentType
    );

    if (matchingDocs.length === 0) {
      findings.push({
        documentId: null,
        requirementTemplateId: templateId,
        findingType: "missing_document",
        severity: isMandatory ? "critical" : "info",
        description: isMandatory
          ? `Missing required document for "${req.title}" (${req.requiredDocumentType}).`
          : `Optional document for "${req.title}" (${req.requiredDocumentType}) was not uploaded.`,
        evidence: {
          requirementCode: req.code,
          requiredDocumentType: req.requiredDocumentType,
          source: req.source,
          isMandatory,
        },
        suggestedAction: isMandatory
          ? `Upload a valid ${
            req.requiredDocumentType.replace(/_/g, " ")
          } document and re-run analysis.`
          : `Optionally upload a ${
            req.requiredDocumentType.replace(/_/g, " ")
          } if applicable to strengthen your submission.`,
      });
      continue;
    }

    // Evaluate each matching doc against requirement rules; requirement is
    // satisfied if at least one matching usable doc passes all rules.
    let reqSatisfied = false;
    const mustBeUnexpired = req.validationRules.mustBeUnexpired === true;
    const maxAgeDays = typeof req.validationRules.maxAgeDays === "number" &&
        Number.isInteger(req.validationRules.maxAgeDays) &&
        req.validationRules.maxAgeDays > 0
      ? req.validationRules.maxAgeDays
      : null;

    for (const doc of matchingDocs) {
      let docPassed = true;
      const issueDate = parseIsoDate(doc.extractedFields.issueDate);
      const expiryDate = parseIsoDate(doc.extractedFields.expiryDate);

      if (
        Array.isArray(req.acceptedFormats) &&
        req.acceptedFormats.length > 0 &&
        typeof doc.mimeType === "string" &&
        doc.mimeType.length > 0 &&
        !req.acceptedFormats.includes(doc.mimeType)
      ) {
        docPassed = false;
        requirementViolationCount++;
        findings.push({
          documentId: doc.id,
          requirementTemplateId: templateId,
          findingType: "requirement_not_met",
          severity: "error",
          description:
            `Document format (${doc.mimeType}) is not in accepted formats (${
              req.acceptedFormats.join(", ")
            }) for "${req.title}".`,
          evidence: {
            requirementCode: req.code,
            documentId: doc.id,
            actualMimeType: doc.mimeType,
            acceptedFormats: req.acceptedFormats,
          },
          suggestedAction:
            `Replace this document with one of the accepted formats: ${
              req.acceptedFormats.join(", ")
            }.`,
        });
      }

      if (mustBeUnexpired) {
        if (!expiryDate) {
          docPassed = false;
          requirementViolationCount++;
          findings.push({
            documentId: doc.id,
            requirementTemplateId: templateId,
            findingType: "incomplete_information",
            severity: "error",
            description:
              `Expiry date could not be verified on ${req.requiredDocumentType} required for "${req.title}".`,
            evidence: {
              requirementCode: req.code,
              documentId: doc.id,
              missingField: "expiryDate",
            },
            suggestedAction:
              "Ensure the page showing the validity/expiry date is uploaded and clearly readable.",
          });
        } else if (expiryDate < todayIso) {
          docPassed = false;
          expiredCount++;
          findings.push({
            documentId: doc.id,
            requirementTemplateId: templateId,
            findingType: "expired_document",
            severity: "critical",
            description:
              `Document for "${req.title}" expired on ${expiryDate}.`,
            evidence: {
              requirementCode: req.code,
              documentId: doc.id,
              expiryDate,
              evaluatedOn: todayIso,
            },
            suggestedAction: `Replace the expired ${
              req.requiredDocumentType.replace(/_/g, " ")
            } with a currently valid version and revalidate.`,
          });
        }
      }

      if (maxAgeDays !== null) {
        if (!issueDate) {
          docPassed = false;
          requirementViolationCount++;
          findings.push({
            documentId: doc.id,
            requirementTemplateId: templateId,
            findingType: "incomplete_information",
            severity: "warning",
            description:
              `Issue date is missing for "${req.title}" (requires document issued within ${maxAgeDays} days).`,
            evidence: {
              requirementCode: req.code,
              documentId: doc.id,
              maxAgeDays,
              missingField: "issueDate",
            },
            suggestedAction:
              "Upload a copy that clearly displays the issue date.",
          });
        } else if (daysBetweenIso(issueDate, todayIso) > maxAgeDays) {
          docPassed = false;
          requirementViolationCount++;
          findings.push({
            documentId: doc.id,
            requirementTemplateId: templateId,
            findingType: "requirement_not_met",
            severity: "error",
            description:
              `Document for "${req.title}" is older than the ${maxAgeDays}-day recency limit.`,
            evidence: {
              requirementCode: req.code,
              documentId: doc.id,
              issueDate,
              maxAgeDays,
              evaluatedOn: todayIso,
            },
            suggestedAction: `Obtain and upload a newer ${
              req.requiredDocumentType.replace(/_/g, " ")
            } issued within the last ${maxAgeDays} days.`,
          });
        }
      }

      if (docPassed) {
        reqSatisfied = true;
      }
    }

    if (reqSatisfied) {
      if (isMandatory) {
        satisfiedMandatoryRequirements++;
      } else {
        satisfiedOptionalRequirements++;
      }
    }
  }

  // Deterministic cross-document applicant identity consistency check.
  const docsWithNames = usableDocs
    .map((doc) => ({
      doc,
      normalizedName: normalizeApplicantName(doc.extractedFields.applicantName),
    }))
    .filter((
      entry,
    ): entry is { doc: VerifiableDocument; normalizedName: string } =>
      entry.normalizedName !== null
    );

  if (docsWithNames.length >= 2) {
    const reference = docsWithNames[0];
    for (let i = 1; i < docsWithNames.length; i++) {
      const candidate = docsWithNames[i];
      if (
        !areApplicantNamesConsistent(
          reference.normalizedName,
          candidate.normalizedName,
        )
      ) {
        nameMismatchCount++;
        findings.push({
          documentId: candidate.doc.id,
          requirementTemplateId: null,
          findingType: "name_mismatch",
          severity: "error",
          description:
            "Applicant name extracted from this document does not match other uploaded documents.",
          evidence: {
            referenceDocumentId: reference.doc.id,
            mismatchedDocumentId: candidate.doc.id,
            comparisonField: "applicantName",
          },
          suggestedAction:
            "Confirm whether middle names, abbreviations, or maiden names differ across documents, or upload supporting name-change documentation.",
        });
      }
    }
  }

  const totalRequirementsForScore = mandatoryRequirements.length > 0
    ? mandatoryRequirements.length
    : authoritativeReqs.length;
  const satisfiedRequirementsForScore = mandatoryRequirements.length > 0
    ? satisfiedMandatoryRequirements
    : satisfiedOptionalRequirements;

  let overallReadiness: OverallReadiness = "ready";
  const hasMissingMandatoryDocs = findings.some((f) =>
    f.findingType === "missing_document" && f.severity !== "info"
  );
  const hasCritical = findings.some((f) => f.severity === "critical");
  const hasErrorOrWarning = findings.some((f) =>
    f.severity === "error" || f.severity === "warning"
  );

  if (authoritativeReqs.length === 0) {
    overallReadiness = "incomplete";
  } else if (hasMissingMandatoryDocs) {
    overallReadiness = "incomplete";
  } else if (hasCritical || unreadableErrorCount > 0) {
    overallReadiness = "not_ready";
  } else if (hasErrorOrWarning) {
    overallReadiness = "needs_attention";
  } else {
    overallReadiness = "ready";
  }

  return {
    overallReadiness,
    findings,
    metrics: {
      totalRequirements: totalRequirementsForScore,
      satisfiedRequirements: satisfiedRequirementsForScore,
      extractedDocumentCount: usableDocs.length,
      documentsWithApplicantName: docsWithNames.length,
      expiredCount,
      unreadableErrorCount,
      unreadableWarningCount,
      dateInconsistencyCount,
      requirementViolationCount,
      nameMismatchCount,
    },
  };
}
