import {
  areApplicantNamesConsistent,
  normalizeApplicantName,
} from "./verification_rules.ts";

export type DocumentMatchStatus =
  | "MATCHED"
  | "POSSIBLE_MATCH"
  | "NOT_MATCHED"
  | "NEEDS_USER_CONFIRMATION"
  | "NEEDS_REVIEW";

export type DocumentLifecycleStage =
  | "uploaded"
  | "classified"
  | "extracted"
  | "matched"
  | "checked"
  | "verified";

export interface MatchableRequirement {
  id: string;
  code: string;
  title: string;
  description: string;
  requiredDocumentType: string;
  isMandatory: boolean;
  requirementScope?:
    | "required_for_all"
    | "conditional"
    | "optional"
    | "not_applicable";
  status: "proposed" | "confirmed" | "rejected";
  issuingAuthority?: string | null;
  acceptedFormats?: string[];
  validationRules?: Record<string, unknown>;
}

export interface MatchableDocument {
  id: string;
  documentType: string;
  documentSubtype?: string | null;
  classificationConfidence?: number | null;
  needsUserConfirmation?: boolean;
  mimeType: string;
  processingStatus: string;
  extractionStatus: "pending" | "processing" | "succeeded" | "failed" | "none";
  qualityStatus: "ok" | "low_quality" | "unreadable";
  qualityIssues?: string[];
  extractedFields: Record<string, unknown>;
}

export interface RequirementDocumentMatchResult {
  documentId: string;
  requirementId: string;
  matchStatus: DocumentMatchStatus;
  confidence: number;
  reason: string;
  matchedSignals: string[];
  discrepancies: string[];
  lifecycleStage: DocumentLifecycleStage;
  whatWasChecked: string[];
  whatCouldNotBeChecked: string[];
  nextAction: string;
}

export interface HonestReadinessSummary {
  totalMandatory: number;
  satisfiedMandatory: number;
  missingMandatory: number;
  optionalCount: number;
  needsReviewCount: number;
  needsConfirmationCount: number;
  uploadedOnlyCount: number;
  readinessPercentage: number | null;
  authenticityLimitation: string;
}

export const AUTHENTICITY_LIMITATION_NOTE =
  "Automated checks compare extracted text and metadata against configured requirement rules only. They cannot prove government authenticity, seal validity, or official acceptance by an institution.";

const LOW_CONFIDENCE_THRESHOLD = 0.72;

// Specific academic document subtypes that must NOT be satisfied blindly by a
// generic `academic_transcript` classification or an incompatible exam level.
const SPECIFIC_CERT_KEYWORDS: Array<{
  key: string;
  pattern: RegExp;
  incompatibleWith: RegExp[];
}> = [
  {
    key: "class_12_marks_statement",
    pattern:
      /\b(?:class\s*(?:12|xii)|senior\s+school|intermediate|hsc|\+2|12th)\b/i,
    incompatibleWith: [/\b(?:class\s*(?:10|x)|secondary\s+school|ssc|10th)\b/i],
  },
  {
    key: "class_10_marksheet",
    pattern: /\b(?:class\s*(?:10|x)|secondary\s+school|ssc|10th|matric)\b/i,
    incompatibleWith: [
      /\b(?:class\s*(?:12|xii)|senior\s+school|intermediate|hsc|12th)\b/i,
    ],
  },
  {
    key: "provisional_certificate",
    pattern: /\bprovisional\b/i,
    incompatibleWith: [
      /\btransfer\s+certificate\b/i,
      /\bbonafide\b/i,
      /\bmarks?\s+statement\b/i,
    ],
  },
  {
    key: "transfer_certificate",
    pattern: /\b(?:transfer\s+certificate|tc|migration)\b/i,
    incompatibleWith: [
      /\bprovisional\b/i,
      /\bbonafide\b/i,
      /\bmarks?\s+statement\b/i,
    ],
  },
  {
    key: "bonafide_certificate",
    pattern: /\b(?:bonafide|study\s+certificate|enrollment\s+letter)\b/i,
    incompatibleWith: [
      /\btransfer\s+certificate\b/i,
      /\bmarks?\s+statement\b/i,
      /\bprovisional\b/i,
    ],
  },
  {
    key: "income_certificate",
    pattern: /\bincome\s+certificate\b/i,
    incompatibleWith: [/\bcaste\b/i, /\bdomicile\b/i, /\bmarks?\b/i],
  },
  {
    key: "caste_certificate",
    pattern: /\b(?:caste|community|sc\/st|obc|ews)\s+certificate\b/i,
    incompatibleWith: [/\bincome\s+certificate\b/i, /\bdomicile\b/i],
  },
];

function normalizeText(value: unknown): string {
  return typeof value === "string"
    ? value.toLowerCase().replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim()
    : "";
}

function buildDocumentEvidenceText(doc: MatchableDocument): string {
  return [
    doc.documentType,
    doc.documentSubtype ?? "",
    doc.extractedFields.documentTitle,
    doc.extractedFields.examinationOrQualification,
    doc.extractedFields.issuerName,
    doc.extractedFields.notes,
  ]
    .map(normalizeText)
    .filter(Boolean)
    .join(" | ");
}

function buildRequirementText(req: MatchableRequirement): string {
  return [
    req.requiredDocumentType,
    req.code,
    req.title,
    req.description,
    req.issuingAuthority ?? "",
  ]
    .map(normalizeText)
    .filter(Boolean)
    .join(" | ");
}

function parseIsoDate(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return null;
  return Number.isFinite(Date.parse(`${trimmed}T00:00:00Z`)) ? trimmed : null;
}

function detectIssuerOverlap(
  reqIssuer: string | null | undefined,
  docIssuer: unknown,
): boolean {
  const r = normalizeText(reqIssuer);
  const d = normalizeText(docIssuer);
  if (!r || !d) return false;
  if (r.includes(d) || d.includes(r)) return true;

  // Common official abbreviation mapping (e.g., CBSE).
  const abbrevPairs: Array<[RegExp, RegExp]> = [
    [/\bcbse\b/, /\bcentral board of secondary education\b/],
    [/\bicse\b/, /\bcouncil for the indian school certificate\b/],
    [/\buidai\b/, /\baadhaar\b/],
  ];
  return abbrevPairs.some(([a, b]) =>
    (a.test(r) && b.test(d)) || (b.test(r) && a.test(d))
  );
}

/**
 * Evaluates a single (document, requirement) pair using extracted text,
 * subtype, exam/qualification, issuing authority, quality, expiry, and
 * applicant identity — NEVER filename alone.
 */
export function matchDocumentToRequirement(
  doc: MatchableDocument,
  req: MatchableRequirement,
  options: {
    todayIso: string;
    referenceApplicantNames?: string[];
  },
): RequirementDocumentMatchResult {
  const whatWasChecked: string[] = [];
  const whatCouldNotBeChecked: string[] = [
    "Official cryptographic authenticity, watermark, or issuing-authority signature registry.",
  ];
  const matchedSignals: string[] = [];
  const discrepancies: string[] = [];

  // Stage 1: Uploaded only (not yet classified/extracted)
  if (
    doc.processingStatus === "uploaded" &&
    doc.documentType === "unknown" &&
    doc.extractionStatus !== "succeeded"
  ) {
    return {
      documentId: doc.id,
      requirementId: req.id,
      matchStatus: "NEEDS_REVIEW",
      confidence: 0,
      reason:
        "Document is uploaded to private storage but has not been classified or extracted yet.",
      matchedSignals,
      discrepancies,
      lifecycleStage: "uploaded",
      whatWasChecked: ["File stored privately and size/type validated."],
      whatCouldNotBeChecked: [
        "Document type, extracted fields, expiry date, and requirement compatibility.",
        ...whatCouldNotBeChecked,
      ],
      nextAction:
        "Run document processing (classify & extract) to check this file.",
    };
  }

  // Extraction failed or pending
  if (doc.extractionStatus !== "succeeded") {
    return {
      documentId: doc.id,
      requirementId: req.id,
      matchStatus: "NEEDS_REVIEW",
      confidence: 0.1,
      reason:
        "Document text extraction has not completed successfully; matching cannot be verified yet.",
      matchedSignals,
      discrepancies: ["Extraction status is not succeeded."],
      lifecycleStage: doc.documentType !== "unknown"
        ? "classified"
        : "uploaded",
      whatWasChecked: ["Private upload recorded."],
      whatCouldNotBeChecked: [
        "Readable document text, dates, and issuing authority.",
        ...whatCouldNotBeChecked,
      ],
      nextAction:
        "Retry processing without re-uploading, or upload a clearer PDF/image.",
    };
  }

  whatWasChecked.push(
    "Document classification and structured field extraction.",
  );

  // Check accepted MIME format
  if (
    Array.isArray(req.acceptedFormats) &&
    req.acceptedFormats.length > 0 &&
    !req.acceptedFormats.includes(doc.mimeType)
  ) {
    discrepancies.push(
      `File format ${doc.mimeType} is not in accepted formats (${
        req.acceptedFormats.join(", ")
      }).`,
    );
  } else {
    whatWasChecked.push("Accepted file format compatibility.");
  }

  const reqText = buildRequirementText(req);
  const docText = buildDocumentEvidenceText(doc);
  const reqTypeNorm = normalizeText(req.requiredDocumentType);
  const docTypeNorm = normalizeText(doc.documentType);

  let score = 0;
  let incompatibleDetected = false;
  let specificityMismatch = false;

  // 1. Direct document type signal
  if (docTypeNorm && docTypeNorm !== "unknown" && docTypeNorm === reqTypeNorm) {
    score += 0.45;
    matchedSignals.push(`Base document type matches (${doc.documentType}).`);
  }

  // 2. Specific subtype / exam / certificate compatibility guards
  for (const spec of SPECIFIC_CERT_KEYWORDS) {
    const reqMatchesSpec = spec.pattern.test(reqText);
    if (!reqMatchesSpec) continue;

    whatWasChecked.push(`Specific certificate/level check (${spec.key}).`);
    if (spec.incompatibleWith.some((re) => re.test(docText))) {
      incompatibleDetected = true;
      discrepancies.push(
        `Document appears to be an incompatible certificate or exam level for "${req.title}".`,
      );
      break;
    }

    if (spec.pattern.test(docText)) {
      score += 0.4;
      matchedSignals.push(
        `Document text matches specific requirement (${spec.key}).`,
      );
    } else if (
      docTypeNorm === "academic transcript" || docTypeNorm === reqTypeNorm
    ) {
      // Do NOT let a generic academic_transcript satisfy a specific certificate automatically!
      specificityMismatch = true;
      discrepancies.push(
        `Generic document type "${doc.documentType}" does not explicitly confirm "${req.title}" details.`,
      );
    }
  }

  // 3. Issuing authority signal
  if (req.issuingAuthority) {
    whatWasChecked.push("Issuing authority comparison.");
    if (
      detectIssuerOverlap(req.issuingAuthority, doc.extractedFields.issuerName)
    ) {
      score += 0.15;
      matchedSignals.push(
        `Issuing authority aligns with ${req.issuingAuthority}.`,
      );
    } else if (doc.extractedFields.issuerName) {
      discrepancies.push(
        `Extracted issuer (${
          String(doc.extractedFields.issuerName)
        }) does not clearly match expected issuer (${req.issuingAuthority}).`,
      );
    } else {
      whatCouldNotBeChecked.push(
        "Issuing authority could not be read from document.",
      );
    }
  }

  // 4. Quality / missing-page check
  const appearsIncomplete = doc.extractedFields.appearsIncomplete === true;
  if (doc.qualityStatus === "unreadable") {
    discrepancies.push("Document image/scan quality is unreadable.");
  } else if (doc.qualityStatus === "low_quality") {
    discrepancies.push(
      "Document has readability warnings; review extracted fields.",
    );
  }
  if (appearsIncomplete) {
    discrepancies.push("Document appears to be missing pages or incomplete.");
  }
  whatWasChecked.push("Legibility and completeness indicators.");

  // 5. Expiry check
  const expiryDate = parseIsoDate(doc.extractedFields.expiryDate);
  if (expiryDate) {
    whatWasChecked.push("Document expiration date check.");
    if (expiryDate < options.todayIso) {
      discrepancies.push(
        `Document expired on ${expiryDate} (evaluated ${options.todayIso}).`,
      );
    }
  } else {
    whatCouldNotBeChecked.push(
      "Expiration date (not present or not applicable on this document).",
    );
  }

  // 6. Applicant name cross-check
  const docName = normalizeApplicantName(doc.extractedFields.applicantName);
  if (
    docName && options.referenceApplicantNames &&
    options.referenceApplicantNames.length > 0
  ) {
    whatWasChecked.push("Cross-document applicant name consistency.");
    const mismatch = options.referenceApplicantNames.some((refName) => {
      const normRef = normalizeApplicantName(refName);
      return normRef && !areApplicantNamesConsistent(docName, normRef);
    });
    if (mismatch) {
      discrepancies.push(
        "Extracted applicant name differs from other uploaded documents in this application.",
      );
    } else {
      matchedSignals.push(
        "Applicant name is consistent with other uploaded documents.",
      );
    }
  }

  const confidence = Number(Math.max(0, Math.min(1, score)).toFixed(3));
  const lowConfidence = Boolean(
    doc.needsUserConfirmation ||
      (typeof doc.classificationConfidence === "number" &&
        doc.classificationConfidence < LOW_CONFIDENCE_THRESHOLD),
  );

  // Determine explicit honest match status & lifecycle stage
  let matchStatus: DocumentMatchStatus;
  let lifecycleStage: DocumentLifecycleStage;
  let reason: string;
  let nextAction: string;

  if (
    incompatibleDetected || (confidence < 0.35 && matchedSignals.length === 0)
  ) {
    matchStatus = "NOT_MATCHED";
    lifecycleStage = "checked";
    reason = incompatibleDetected
      ? `Document does not satisfy "${req.title}" due to incompatible type, certificate kind, or exam level.`
      : `Extracted document content does not match "${req.title}".`;
    nextAction =
      `Upload the correct document for "${req.title}" or replace this file.`;
  } else if (
    doc.qualityStatus === "unreadable" ||
    appearsIncomplete ||
    discrepancies.some((d) =>
      /expired|differs|not in accepted formats/i.test(d)
    )
  ) {
    matchStatus = "NEEDS_REVIEW";
    lifecycleStage = "checked";
    reason =
      `Document resembles "${req.title}", but automated checks flagged issues: ${
        discrepancies.join(" ")
      }`;
    nextAction =
      "Review the flagged issues and replace the document if needed.";
  } else if (lowConfidence || specificityMismatch) {
    matchStatus = "NEEDS_USER_CONFIRMATION";
    lifecycleStage = "matched";
    reason = specificityMismatch
      ? `Document may satisfy "${req.title}", but generic classification cannot confirm exact subtype/exam details.`
      : `Classification confidence is low (${
        Math.round((doc.classificationConfidence ?? 0) * 100)
      }%). Confirm this document matches "${req.title}".`;
    nextAction =
      "Confirm that this is the exact required document, or upload a clearer copy.";
  } else if (confidence >= 0.6) {
    matchStatus = "MATCHED";
    // Only mark `verified` when requirement is confirmed/authoritative and zero blocking discrepancies exist.
    lifecycleStage = req.status === "confirmed" && discrepancies.length === 0
      ? "verified"
      : "checked";
    reason =
      `Document matches "${req.title}" based on extracted content and metadata.`;
    nextAction = lifecycleStage === "verified"
      ? "Automated checks passed. Keep original ready for official portal submission."
      : "Confirm this requirement in your checklist to include it in official readiness scoring.";
  } else {
    matchStatus = "POSSIBLE_MATCH";
    lifecycleStage = "matched";
    reason =
      `Document partially aligns with "${req.title}", but key identifying fields could not be confirmed.`;
    nextAction =
      "Review extracted details and confirm whether this file satisfies the requirement.";
  }

  return {
    documentId: doc.id,
    requirementId: req.id,
    matchStatus,
    confidence,
    reason,
    matchedSignals,
    discrepancies,
    lifecycleStage,
    whatWasChecked,
    whatCouldNotBeChecked,
    nextAction,
  };
}

/**
 * Matches every uploaded document against every active requirement so one
 * document can legitimately satisfy multiple compatible requirements without
 * double-counting readiness scores.
 */
export function matchDocumentsToRequirements(params: {
  documents: MatchableDocument[];
  requirements: MatchableRequirement[];
  todayIso: string;
}): {
  matches: RequirementDocumentMatchResult[];
  readiness: HonestReadinessSummary;
} {
  const activeReqs = params.requirements.filter(
    (r) => r.status !== "rejected" && r.requirementScope !== "not_applicable",
  );
  const referenceNames = params.documents
    .filter((d) => d.extractionStatus === "succeeded")
    .map((d) => d.extractedFields.applicantName)
    .filter((n): n is string => typeof n === "string" && n.trim().length > 1);

  const matches: RequirementDocumentMatchResult[] = [];
  for (const doc of params.documents) {
    for (const req of activeReqs) {
      const result = matchDocumentToRequirement(doc, req, {
        todayIso: params.todayIso,
        referenceApplicantNames: referenceNames.filter((n) =>
          normalizeApplicantName(n) !==
            normalizeApplicantName(doc.extractedFields.applicantName)
        ),
      });
      matches.push(result);
    }
  }

  const mandatoryReqs = activeReqs.filter(
    (r) =>
      r.isMandatory &&
      (r.requirementScope === undefined ||
        r.requirementScope === "required_for_all"),
  );
  const optionalCount = activeReqs.length - mandatoryReqs.length;

  let satisfiedMandatory = 0;
  let missingMandatory = 0;
  let needsReviewCount = 0;
  let needsConfirmationCount = 0;

  for (const req of mandatoryReqs) {
    const reqMatches = matches.filter((m) => m.requirementId === req.id);
    if (reqMatches.some((m) => m.lifecycleStage === "verified")) {
      satisfiedMandatory += 1;
    } else if (reqMatches.some((m) => m.matchStatus === "NEEDS_REVIEW")) {
      needsReviewCount += 1;
    } else if (
      reqMatches.some((m) =>
        m.matchStatus === "NEEDS_USER_CONFIRMATION" ||
        m.matchStatus === "POSSIBLE_MATCH"
      )
    ) {
      needsConfirmationCount += 1;
    } else {
      missingMandatory += 1;
    }
  }

  const uploadedOnlyCount = params.documents.filter(
    (d) => d.documentType === "unknown" && d.extractionStatus !== "succeeded",
  ).length;

  const readinessPercentage = mandatoryReqs.length > 0
    ? Math.round((satisfiedMandatory / mandatoryReqs.length) * 100)
    : null;

  return {
    matches,
    readiness: {
      totalMandatory: mandatoryReqs.length,
      satisfiedMandatory,
      missingMandatory,
      optionalCount,
      needsReviewCount,
      needsConfirmationCount,
      uploadedOnlyCount,
      readinessPercentage,
      authenticityLimitation: AUTHENTICITY_LIMITATION_NOTE,
    },
  };
}
