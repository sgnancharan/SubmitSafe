/**
 * Canonical types, modular category registry, authority ranking, and URL helpers
 * for SUBMITSAFE's AI application research, verification, and acquisition engine.
 */

export type ApplicationCategorySlug =
  | "university-admission"
  | "scholarship-application"
  | "government-scheme"
  | "government-certificate"
  | "job-internship"
  | "grant-fellowship"
  | "hackathon-competition"
  | "tender-business"
  | "visa-study-abroad"
  | "other-application";

export interface CategoryDefinition {
  slug: ApplicationCategorySlug;
  label: string;
  description: string;
  examplePrompt: string;
  searchKeywords: string[];
  relevantIntakeFields: IntakeFieldKey[];
}

export type IntakeFieldKey =
  | "applicationName"
  | "organization"
  | "country"
  | "stateOrRegion"
  | "educationLevel"
  | "courseOrRole"
  | "academicYearOrCycle"
  | "officialUrl"
  | "specialCircumstances";

export interface ApplicationIntakeContext {
  categorySlug?: ApplicationCategorySlug;
  applicationName?: string;
  organization?: string;
  country?: string;
  stateOrRegion?: string;
  educationLevel?: string;
  courseOrRole?: string;
  academicYearOrCycle?: string;
  officialUrl?: string;
  specialCircumstances?: string;
}

export const APPLICATION_CATEGORIES: readonly CategoryDefinition[] = [
  {
    slug: "scholarship-application",
    label: "Scholarships",
    description:
      "Merit, need-based, government, and private scholarship applications.",
    examplePrompt:
      "I want to apply for a government scholarship for engineering students in Andhra Pradesh.",
    searchKeywords: [
      "scholarship",
      "eligibility",
      "required documents",
      "apply",
    ],
    relevantIntakeFields: [
      "applicationName",
      "organization",
      "country",
      "stateOrRegion",
      "educationLevel",
      "courseOrRole",
      "academicYearOrCycle",
      "officialUrl",
      "specialCircumstances",
    ],
  },
  {
    slug: "university-admission",
    label: "College & University Admissions",
    description: "Undergraduate, postgraduate, and doctoral admission packets.",
    examplePrompt:
      "I am applying for an M.S. in Computer Science admission for Fall 2027.",
    searchKeywords: [
      "admission requirements",
      "required documents",
      "deadline",
      "application portal",
    ],
    relevantIntakeFields: [
      "applicationName",
      "organization",
      "country",
      "educationLevel",
      "courseOrRole",
      "academicYearOrCycle",
      "officialUrl",
      "specialCircumstances",
    ],
  },
  {
    slug: "government-scheme",
    label: "Government Schemes",
    description:
      "Central and state welfare, subsidy, housing, or financial-aid schemes.",
    examplePrompt:
      "I want to apply for a state government housing or welfare scheme.",
    searchKeywords: ["official scheme", "eligibility", "documents required"],
    relevantIntakeFields: [
      "applicationName",
      "organization",
      "country",
      "stateOrRegion",
      "academicYearOrCycle",
      "officialUrl",
      "specialCircumstances",
    ],
  },
  {
    slug: "government-certificate",
    label: "Government Certificates",
    description:
      "Income, caste, domicile, birth, residency, or clearance certificates.",
    examplePrompt: "I need to apply for an income certificate in my state.",
    searchKeywords: [
      "how to apply",
      "issuing authority",
      "required documents",
      "fees processing time",
    ],
    relevantIntakeFields: [
      "applicationName",
      "country",
      "stateOrRegion",
      "officialUrl",
      "specialCircumstances",
    ],
  },
  {
    slug: "job-internship",
    label: "Jobs & Internships",
    description:
      "Public-sector exams, private roles, graduate programs, and internships.",
    examplePrompt:
      "I am applying for a software engineering internship or government job recruitment.",
    searchKeywords: [
      "application instructions",
      "documents required",
      "eligibility",
      "deadline",
    ],
    relevantIntakeFields: [
      "applicationName",
      "organization",
      "country",
      "courseOrRole",
      "academicYearOrCycle",
      "officialUrl",
      "specialCircumstances",
    ],
  },
  {
    slug: "grant-fellowship",
    label: "Grants & Fellowships",
    description:
      "Research grants, startup grants, and national/international fellowships.",
    examplePrompt:
      "I want to apply for a research fellowship or innovation grant.",
    searchKeywords: [
      "fellowship",
      "grant",
      "eligibility",
      "required documents",
    ],
    relevantIntakeFields: [
      "applicationName",
      "organization",
      "country",
      "educationLevel",
      "courseOrRole",
      "academicYearOrCycle",
      "officialUrl",
      "specialCircumstances",
    ],
  },
  {
    slug: "hackathon-competition",
    label: "Hackathons & Competitions",
    description:
      "Student hackathons, innovation challenges, and academic competitions.",
    examplePrompt: "I want to register for a national student hackathon.",
    searchKeywords: ["rules", "registration", "eligibility", "deadline"],
    relevantIntakeFields: [
      "applicationName",
      "organization",
      "country",
      "educationLevel",
      "academicYearOrCycle",
      "officialUrl",
    ],
  },
  {
    slug: "tender-business",
    label: "Tenders & Business Applications",
    description:
      "Vendor registrations, business licenses, MSME registrations, and tenders.",
    examplePrompt:
      "I need to submit a vendor tender or business license application.",
    searchKeywords: [
      "tender documents",
      "eligibility",
      "required certificates",
      "fees",
    ],
    relevantIntakeFields: [
      "applicationName",
      "organization",
      "country",
      "stateOrRegion",
      "academicYearOrCycle",
      "officialUrl",
      "specialCircumstances",
    ],
  },
  {
    slug: "visa-study-abroad",
    label: "Visa & Study Abroad",
    description:
      "Student visas, work visas, exchange programs, and consular filings.",
    examplePrompt: "I am preparing documents for a student visa application.",
    searchKeywords: [
      "official visa checklist",
      "required documents",
      "fees",
      "processing time",
    ],
    relevantIntakeFields: [
      "applicationName",
      "organization",
      "country",
      "stateOrRegion",
      "educationLevel",
      "academicYearOrCycle",
      "officialUrl",
      "specialCircumstances",
    ],
  },
  {
    slug: "other-application",
    label: "Other Applications",
    description: "Any other legitimate official application process.",
    examplePrompt:
      "I need help preparing documents for an official application.",
    searchKeywords: ["official requirements", "documents required", "apply"],
    relevantIntakeFields: [
      "applicationName",
      "organization",
      "country",
      "stateOrRegion",
      "academicYearOrCycle",
      "officialUrl",
      "specialCircumstances",
    ],
  },
] as const;

export function getCategoryDefinition(
  slug: string | undefined,
): CategoryDefinition {
  return APPLICATION_CATEGORIES.find((c) => c.slug === slug) ??
    APPLICATION_CATEGORIES[APPLICATION_CATEGORIES.length - 1];
}

export type SourceKind =
  | "official_government"
  | "official_institution"
  | "official_portal"
  | "issuing_authority"
  | "recognized_organization"
  | "supplementary";

export type ResearchJobStatus =
  | "queued"
  | "searching"
  | "extracting"
  | "analyzing"
  | "verifying"
  | "generating_document_guides"
  | "completed"
  | "partially_completed"
  | "failed"
  | "cancelled";

export type RequirementVerificationStatus =
  | "verified"
  | "partially_verified"
  | "conflicting"
  | "unverified"
  | "outdated"
  | "needs_human_review";

export type RequirementScope =
  | "required_for_all"
  | "conditional"
  | "optional"
  | "not_applicable";

export type UserTrackingStatus =
  | "missing"
  | "already_available"
  | "obtaining"
  | "uploaded"
  | "saved_for_later";

export interface SupportingEvidenceItem {
  sourceUrl: string;
  sourceTitle: string;
  sourceKind: SourceKind;
  authorityTier: number;
  excerpt: string;
  verifiedInScrapedContent: boolean;
}

export interface AcquisitionActionLink {
  label: string;
  url: string;
  linkType:
    | "apply_online"
    | "download_form"
    | "track_application"
    | "contact_authority"
    | "official_instructions";
  isOfficial: boolean;
}

export interface DocumentAcquisitionGuide {
  issuingAuthority: string | null;
  onlineProcedure: {
    available: boolean;
    portalName: string | null;
    portalUrl: string | null;
    steps: string[];
  };
  offlineProcedure: {
    available: boolean;
    officeToVisit: string | null;
    steps: string[];
    whatToCarry: string[];
  };
  supportingDocuments: string[];
  officialFee: string | null;
  processingTime: string | null;
  feeAndTimeStatus:
    | "verified"
    | "not_confirmed";
  alternativesAndSpecialCases: string[];
  actionLinks: AcquisitionActionLink[];
}

export interface DiscoveredSourceInput {
  url: string;
  canonicalUrl: string;
  domain: string;
  title: string;
  snippet: string;
  sourceKind: SourceKind;
  authorityTier: number;
  searchQuery: string;
}

export const AUTHORITY_TIER_ORDER: Record<SourceKind, number> = {
  official_government: 1,
  official_institution: 2,
  official_portal: 3,
  issuing_authority: 4,
  recognized_organization: 5,
  supplementary: 6,
};

/**
 * Normalizes a URL for deduplication (strips fragments, trailing slashes, and
 * common tracking query parameters while preserving meaningful query keys).
 */
export function canonicalizeUrl(rawUrl: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return null;
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return null;
  }

  parsed.hash = "";
  parsed.hostname = parsed.hostname.toLowerCase();

  for (const key of [...parsed.searchParams.keys()]) {
    if (
      key.toLowerCase().startsWith("utm_") ||
      key.toLowerCase() === "fbclid" ||
      key.toLowerCase() === "gclid" ||
      key.toLowerCase() === "ref"
    ) {
      parsed.searchParams.delete(key);
    }
  }

  const sortedParams = [...parsed.searchParams.entries()].sort(([a], [b]) =>
    a.localeCompare(b)
  );
  parsed.search = "";
  for (const [key, value] of sortedParams) {
    parsed.searchParams.append(key, value);
  }

  let normalized = parsed.toString();
  if (normalized.endsWith("/") && parsed.pathname !== "/") {
    normalized = normalized.slice(0, -1);
  }
  return normalized.length <= 2048 ? normalized : null;
}

/**
 * Classifies a source domain into the locked SUBMITSAFE authority hierarchy:
 * 1. Government (.gov, .nic.in, .gov.in, .mil, .gouv.*, .gob.*, etc.)
 * 2. University/institution (.edu, .ac.*, .edu.*)
 * 3. Official application portal (explicit official URL or portal.* on org/gov/edu)
 * 4. Issuing authority (common official issuing keywords on trusted domains)
 * 5. Recognized organization (.org, .int)
 * 6. Supplementary reference (all other domains)
 */
export function classifySourceAuthority(
  rawUrl: string,
  title = "",
  preferredOfficialUrl?: string,
): { sourceKind: SourceKind; authorityTier: number; domain: string } {
  let hostname = "";
  try {
    hostname = new URL(rawUrl).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return {
      sourceKind: "supplementary",
      authorityTier: AUTHORITY_TIER_ORDER.supplementary,
      domain: "unknown",
    };
  }

  let preferredHost = "";
  if (preferredOfficialUrl) {
    try {
      preferredHost = new URL(preferredOfficialUrl).hostname.toLowerCase()
        .replace(/^www\./, "");
    } catch {
      preferredHost = "";
    }
  }

  const govPattern =
    /(?:^|\.)(?:gov|nic\.in|gov\.in|mil|gouv\.[a-z]{2}|gob\.[a-z]{2}|gov\.[a-z]{2,3}|europa\.eu)$/;
  const eduPattern = /(?:^|\.)(?:edu|edu\.[a-z]{2,3}|ac\.[a-z]{2,3})$/;
  const orgPattern = /(?:^|\.)(?:org|int|org\.[a-z]{2,3})$/;
  const portalPattern =
    /\b(?:portal|apply|applications|admission|admissions|scholarship|scholarships|recruitment|epass|meeseva|digilocker|parivahan|passportindia)\b/i;

  if (govPattern.test(hostname)) {
    return {
      sourceKind: "official_government",
      authorityTier: AUTHORITY_TIER_ORDER.official_government,
      domain: hostname,
    };
  }

  if (eduPattern.test(hostname)) {
    return {
      sourceKind: "official_institution",
      authorityTier: AUTHORITY_TIER_ORDER.official_institution,
      domain: hostname,
    };
  }

  if (preferredHost && hostname === preferredHost) {
    return {
      sourceKind: "official_portal",
      authorityTier: AUTHORITY_TIER_ORDER.official_portal,
      domain: hostname,
    };
  }

  if (
    portalPattern.test(hostname) &&
    /\b(?:official|government|university|department|ministry|commission|board|authority)\b/i
      .test(title)
  ) {
    return {
      sourceKind: "issuing_authority",
      authorityTier: AUTHORITY_TIER_ORDER.issuing_authority,
      domain: hostname,
    };
  }

  if (orgPattern.test(hostname)) {
    return {
      sourceKind: "recognized_organization",
      authorityTier: AUTHORITY_TIER_ORDER.recognized_organization,
      domain: hostname,
    };
  }

  return {
    sourceKind: "supplementary",
    authorityTier: AUTHORITY_TIER_ORDER.supplementary,
    domain: hostname,
  };
}

export function slugifyRequirementCode(raw: string): string {
  const cleaned = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 80);
  return cleaned.length > 0 ? cleaned : "requirement_item";
}
