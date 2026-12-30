export type ApplicationCategorySlug =
  | "scholarship-application"
  | "university-admission"
  | "government-scheme"
  | "government-certificate"
  | "job-internship"
  | "grant-fellowship"
  | "hackathon-competition"
  | "tender-business"
  | "visa-study-abroad"
  | "other-application";

export interface CategoryPreset {
  slug: ApplicationCategorySlug;
  label: string;
  examplePrompt: string;
}

export const CATEGORY_PRESETS: readonly CategoryPreset[] = [
  {
    slug: "scholarship-application",
    label: "Scholarships",
    examplePrompt:
      "I want to apply for a government scholarship for engineering students in Andhra Pradesh.",
  },
  {
    slug: "university-admission",
    label: "University Admissions",
    examplePrompt:
      "I am applying for an undergraduate or graduate university admission.",
  },
  {
    slug: "government-certificate",
    label: "Gov Certificates",
    examplePrompt:
      "I need to obtain an income certificate in Andhra Pradesh, India.",
  },
  {
    slug: "government-scheme",
    label: "Gov Schemes",
    examplePrompt:
      "I want to apply for a state or central government scheme.",
  },
  {
    slug: "job-internship",
    label: "Jobs & Internships",
    examplePrompt:
      "I am applying for a software engineering internship or public-sector job.",
  },
  {
    slug: "grant-fellowship",
    label: "Grants & Fellowships",
    examplePrompt:
      "I want to apply for a research fellowship or startup grant.",
  },
  {
    slug: "hackathon-competition",
    label: "Hackathons",
    examplePrompt:
      "I want to register for a national student hackathon.",
  },
  {
    slug: "tender-business",
    label: "Tenders & Business",
    examplePrompt:
      "I need to submit a business license or government tender application.",
  },
  {
    slug: "visa-study-abroad",
    label: "Visa & Study Abroad",
    examplePrompt:
      "I am preparing documents for a student visa application.",
  },
];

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

export interface ConversationMessage {
  role: "user" | "assistant";
  content: string;
  createdAt: string;
}

export interface IntakeFieldItem {
  key: string;
  label: string;
}

export interface IntakeReadinessSignal {
  ready_for_research: boolean;
  missing_fields: IntakeFieldItem[];
  optional_fields: IntakeFieldItem[];
  readiness_reason: string | null;
}

export interface IntakeConversationDto {
  id: string;
  title: string;
  category_slug: string;
  intake_context: ApplicationIntakeContext;
  messages: ConversationMessage[];
  missing_fields: IntakeFieldItem[];
  optional_fields?: IntakeFieldItem[];
  readiness_reason?: string | null;
  ready_for_research: boolean;
  status: "active" | "researching" | "completed" | "archived";
  updated_at: string;
}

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

export type SourceKind =
  | "official_government"
  | "official_institution"
  | "official_portal"
  | "issuing_authority"
  | "recognized_organization"
  | "supplementary";

export interface ResearchJobDto {
  id: string;
  application_id: string | null;
  conversation_id: string | null;
  research_version: number;
  category_slug: string;
  status: ResearchJobStatus;
  progress_summary: string;
  queries_executed?: string[];
  application_summary: {
    officialApplicationUrl?: string | null;
    applicationDeadline?: string | null;
    applicationFee?: string | null;
    eligibilitySummary?: string;
    overallNotes?: string;
    outdatedWarning?: boolean;
    conflictingCount?: number;
    verifiedCount?: number;
    unverifiedCount?: number;
  };
  api_usage?: {
    serpCalls?: number;
    scraperCalls?: number;
    geminiCalls?: number;
    cacheHits?: number;
    failures?: number;
  };
  error_code: string | null;
  error_message: string | null;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
}

export interface ResearchSourceDto {
  id: string;
  url: string;
  domain: string;
  title: string;
  snippet: string;
  source_kind: SourceKind;
  authority_tier: number;
  scrape_status: string;
  last_updated_text: string | null;
  error_reason: string | null;
}

export interface DocumentAcquisitionGuideDto {
  issuingAuthority?: string | null;
  onlineProcedure?: {
    available: boolean;
    portalName?: string | null;
    portalUrl?: string | null;
    steps: string[];
  };
  offlineProcedure?: {
    available: boolean;
    officeToVisit?: string | null;
    steps: string[];
    whatToCarry: string[];
  };
  supportingDocuments?: string[];
  officialFee?: string | null;
  processingTime?: string | null;
  feeAndTimeStatus?: "verified" | "not_confirmed";
  alternativesAndSpecialCases?: string[];
  actionLinks?: Array<{
    label: string;
    url: string;
    linkType:
      | "apply_online"
      | "download_form"
      | "track_application"
      | "contact_authority"
      | "official_instructions";
    isOfficial: boolean;
  }>;
}

export interface ResearchRequirementDto {
  id: string;
  research_job_id: string;
  code: string;
  claim_title: string;
  document_name: string | null;
  description: string;
  why_required: string;
  requirement_scope: RequirementScope;
  condition_explanation: string | null;
  required_document_type: string;
  accepted_formats: string[];
  validity_guidance: string | null;
  issuing_authority: string | null;
  verification_status: RequirementVerificationStatus;
  verification_reason: string;
  conflict_notes: string | null;
  official_source_url: string | null;
  supporting_evidence: Array<{
    sourceUrl: string;
    sourceTitle: string;
    sourceKind: SourceKind;
    authorityTier: number;
    excerpt: string;
    verifiedInScrapedContent: boolean;
  }>;
  cross_check_count: number;
  acquisition_guide: DocumentAcquisitionGuideDto;
  user_tracking_status: UserTrackingStatus;
}

export interface ResearchBundleResponse {
  job: ResearchJobDto | null;
  sources: ResearchSourceDto[];
  requirements: ResearchRequirementDto[];
  missingProviders?: string[];
  reusedCache?: boolean;
  completed?: boolean;
  nextStep?: string | null;
}
