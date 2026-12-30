import type {
  IntakeConversationDto,
  IntakeFieldItem,
  IntakeReadinessSignal,
  RequirementScope,
  RequirementVerificationStatus,
  ResearchBundleResponse,
  ResearchJobStatus,
  ResearchRequirementDto,
  ResearchSourceDto,
} from "./types";

export type ResearchCtaLifecyclePhase =
  | "hidden"
  | "ready"
  | "researching"
  | "completed"
  | "failed";

export interface ResearchCtaState {
  phase: ResearchCtaLifecyclePhase;
  showCta: boolean;
  readyForResearch: boolean;
  missingFields: IntakeFieldItem[];
  optionalFields: IntakeFieldItem[];
  readinessReason: string | null;
  progressMessage: string | null;
  completedRequirementsCount: number | null;
  errorMessage: string | null;
}

const IN_PROGRESS_JOB_STATUSES = new Set<ResearchJobStatus>([
  "queued",
  "searching",
  "extracting",
  "analyzing",
  "verifying",
  "generating_document_guides",
]);

/**
 * Strictly gates the "Research requirements" CTA lifecycle into mutually
 * exclusive states (`hidden`, `ready`, `researching`, `completed`, `failed`)
 * driven by the backend AI's structured readiness signal and the persisted
 * research job linked to the active conversation.
 */
export function resolveResearchCtaState(params: {
  conversation: IntakeConversationDto | null;
  readinessSignal: IntakeReadinessSignal | null;
  hasFollowUpQuestions: boolean;
  isResearchStarting: boolean;
  isResearchActiveForConversation: boolean;
  detailsChangedPendingReassessment: boolean;
  latestJobForConversation?: {
    id: string;
    status: ResearchJobStatus;
    error_message: string | null;
  } | null;
  completedRequirementsCount?: number | null;
  researchErrorMessage?: string | null;
}): ResearchCtaState {
  const {
    conversation,
    readinessSignal,
    hasFollowUpQuestions,
    isResearchStarting,
    isResearchActiveForConversation,
    detailsChangedPendingReassessment,
    latestJobForConversation = null,
    completedRequirementsCount = null,
    researchErrorMessage = null,
  } = params;

  if (!conversation) {
    return {
      phase: "hidden",
      showCta: false,
      readyForResearch: false,
      missingFields: [],
      optionalFields: [],
      readinessReason: null,
      progressMessage: null,
      completedRequirementsCount: null,
      errorMessage: null,
    };
  }

  const missingFields =
    readinessSignal?.missing_fields ?? conversation.missing_fields ?? [];
  const optionalFields =
    readinessSignal?.optional_fields ?? conversation.optional_fields ?? [];
  const readinessReason =
    readinessSignal?.readiness_reason ??
    conversation.readiness_reason ??
    null;

  // Explicit structured boolean from the backend AI — NEVER overridden client-side.
  const backendReady =
    typeof readinessSignal?.ready_for_research === "boolean"
      ? readinessSignal.ready_for_research
      : conversation.ready_for_research === true;

  const readyForResearch =
    backendReady &&
    missingFields.length === 0 &&
    !hasFollowUpQuestions &&
    !detailsChangedPendingReassessment;

  // 1. RESEARCHING — takes immediate precedence once clicked or restored in-flight
  const jobIsInProgress = Boolean(
    latestJobForConversation &&
      IN_PROGRESS_JOB_STATUSES.has(latestJobForConversation.status),
  );
  if (
    isResearchStarting ||
    (isResearchActiveForConversation &&
      (!latestJobForConversation || jobIsInProgress)) ||
    (!detailsChangedPendingReassessment && jobIsInProgress)
  ) {
    const friendly = latestJobForConversation
      ? formatUserFriendlyResearchStatus(latestJobForConversation.status)
      : null;
    return {
      phase: "researching",
      showCta: false,
      readyForResearch,
      missingFields,
      optionalFields,
      readinessReason,
      progressMessage:
        friendly?.message ??
        "Looking up official guidelines and preparing your checklist.",
      completedRequirementsCount: null,
      errorMessage: null,
    };
  }

  // 2. FAILED — explicit error & retry action; never show false success
  const jobFailed = Boolean(
    latestJobForConversation &&
      (latestJobForConversation.status === "failed" ||
        latestJobForConversation.status === "cancelled"),
  );
  if (
    !detailsChangedPendingReassessment &&
    (Boolean(researchErrorMessage) || jobFailed)
  ) {
    return {
      phase: "failed",
      showCta: false,
      readyForResearch,
      missingFields,
      optionalFields,
      readinessReason,
      progressMessage: null,
      completedRequirementsCount: null,
      errorMessage:
        researchErrorMessage ||
        latestJobForConversation?.error_message ||
        "We could not finish researching official requirements. Please retry.",
    };
  }

  // 3. COMPLETED — button stays permanently hidden for this completed run
  const jobCompleted = Boolean(
    latestJobForConversation &&
      (latestJobForConversation.status === "completed" ||
        latestJobForConversation.status === "partially_completed"),
  );
  if (!detailsChangedPendingReassessment && jobCompleted) {
    return {
      phase: "completed",
      showCta: false,
      readyForResearch: false,
      missingFields,
      optionalFields,
      readinessReason,
      progressMessage: null,
      completedRequirementsCount,
      errorMessage: null,
    };
  }

  // 4. READY — AI explicitly confirmed readiness with no blockers or follow-ups
  if (readyForResearch && conversation.status !== "researching") {
    return {
      phase: "ready",
      showCta: true,
      readyForResearch: true,
      missingFields,
      optionalFields,
      readinessReason,
      progressMessage: null,
      completedRequirementsCount: null,
      errorMessage: null,
    };
  }

  // 5. HIDDEN — awaiting clarification or reassessment after details changed
  return {
    phase: "hidden",
    showCta: false,
    readyForResearch: false,
    missingFields,
    optionalFields,
    readinessReason,
    progressMessage: null,
    completedRequirementsCount: null,
    errorMessage: null,
  };
}

export interface IntakeReadinessEvaluation {
  readyForResearch: boolean;
  missingFields: Array<{ key: string; label: string }>;
  optionalFields: Array<{ key: string; label: string }>;
}

const NATIONAL_DOCUMENT_RE =
  /\b(?:pan\s*card|permanent\s+account\s+number|passport|aadhaar|aadhar|voter\s*id|epic|epfo|pf\s+withdrawal|uan|nps|itr|income\s+tax\s+return|gst\s+registration|udyam|msme|national\s+scholarship|nsp|pm\s*kisan|pmay|jan\s*dhan|digilocker|cbse|icse|jee|neet|gate|cat|upsc|ssc\s+cgl|cuet|national\s+exam)\b/i;

const STATE_SPECIFIC_DOCUMENT_RE =
  /\b(?:state\s+scholarship|post\s*matric|domicile|caste\s+certificate|income\s+certificate|residence\s+certificate|ration\s+card|encumbrance|land\s+record|pattadar|meeseva|e-?district|state\s+quota|eapcet|eamcet|kcet|mht\s*cet|tnea|ts\s+epass|jnanabhumi|vidya\s*d[ee]vena|vasathi\s*d[ee]vena)\b/i;

function hasText(value: string | undefined | null): boolean {
  return typeof value === "string" && value.trim().length > 0;
}

/**
 * Determines whether an intake conversation has sufficient context to invoke
 * `POST /functions/v1/research/start`, without treating `stateOrRegion` as
 * universally mandatory.
 *
 * - Always requires `applicationName` (>= 2 chars) because `/research/start`
 *   rejects requests without it.
 * - Requires `country` unless an `officialUrl` is already provided.
 * - Requires `stateOrRegion` ONLY for clearly state/region-specific schemes
 *   or certificates (e.g. Income Certificate, Caste Certificate, Domicile,
 *   Post Matric Scholarship) when no `officialUrl` is provided.
 * - Treats `stateOrRegion` as optional for national documents (e.g. PAN card,
 *   Passport, Aadhaar), jobs/visas, and institution-specific applications.
 */
export function evaluateClientIntakeReadiness(
  conversation: Pick<
    IntakeConversationDto,
    "category_slug" | "intake_context" | "missing_fields" | "ready_for_research"
  > | null,
): IntakeReadinessEvaluation {
  if (!conversation) {
    return { readyForResearch: false, missingFields: [], optionalFields: [] };
  }

  const ctx = conversation.intake_context ?? {};
  const category = (ctx.categorySlug || conversation.category_slug || "")
    .trim()
    .toLowerCase();
  const hasAppName =
    typeof ctx.applicationName === "string" &&
    ctx.applicationName.trim().length >= 2;
  const hasCountry = hasText(ctx.country);
  const hasState = hasText(ctx.stateOrRegion);
  const hasOfficialUrl = hasText(ctx.officialUrl);

  const combinedText = [
    ctx.applicationName,
    ctx.organization,
    ctx.courseOrRole,
    ctx.specialCircumstances,
  ]
    .filter((v): v is string => hasText(v))
    .join(" ");

  const isNational = NATIONAL_DOCUMENT_RE.test(combinedText);
  const isStateSpecific =
    !isNational && STATE_SPECIFIC_DOCUMENT_RE.test(combinedText);

  const missingFields: Array<{ key: string; label: string }> = [];
  const optionalFields: Array<{ key: string; label: string }> = [];

  if (!hasAppName) {
    missingFields.push({
      key: "applicationName",
      label: "Exact application / program name",
    });
  }

  if (!hasCountry && !hasOfficialUrl) {
    missingFields.push({
      key: "country",
      label: "Country",
    });
  }

  const stateRequired =
    !isNational &&
    !hasOfficialUrl &&
    isStateSpecific &&
    (category === "government-certificate" ||
      category === "scholarship-application" ||
      category === "government-scheme" ||
      category === "other-application" ||
      !category);

  if (!hasState) {
    if (stateRequired) {
      missingFields.push({
        key: "stateOrRegion",
        label: "State / region",
      });
    } else if (!isNational) {
      optionalFields.push({
        key: "stateOrRegion",
        label: "State / region",
      });
    }
  }

  // Keep any non-state server-reported missing fields that we still lack locally.
  for (const mf of conversation.missing_fields ?? []) {
    if (
      mf.key === "stateOrRegion" &&
      !stateRequired
    ) {
      continue;
    }
    if (mf.key === "country" && (hasCountry || hasOfficialUrl)) {
      continue;
    }
    if (mf.key === "applicationName" && hasAppName) {
      continue;
    }
    if (
      !missingFields.some((existing) => existing.key === mf.key) &&
      !hasText((ctx as Record<string, string | undefined>)[mf.key])
    ) {
      missingFields.push(mf);
    }
  }

  return {
    readyForResearch: missingFields.length === 0,
    missingFields,
    optionalFields,
  };
}

export interface ResearchWorkflowResult {
  ok: boolean;
  bundle: ResearchBundleResponse | null;
  errorMessage: string | null;
  requirementsFound: number;
}

/**
 * Starts a research job for the conversation and executes bounded `202`
 * continuation steps until completion, returning honest success/error state.
 */
export async function runResearchWorkflow(params: {
  conversationId: string;
  startResearchFn: (args: {
    conversationId: string;
  }) => Promise<{ status: number; bundle: ResearchBundleResponse }>;
  stepResearchFn: (
    jobId: string,
  ) => Promise<{ status: number; bundle: ResearchBundleResponse }>;
  onBundle?: (bundle: ResearchBundleResponse) => void;
  maxSteps?: number;
}): Promise<ResearchWorkflowResult> {
  const maxSteps = params.maxSteps ?? 8;
  try {
    const started = await params.startResearchFn({
      conversationId: params.conversationId,
    });
    let current = started.bundle;
    params.onBundle?.(current);

    if (started.status === 202 && current.job?.id) {
      const jobId = current.job.id;
      for (let i = 0; i < maxSteps; i += 1) {
        const next = await params.stepResearchFn(jobId);
        current = next.bundle;
        params.onBundle?.(current);
        if (next.status !== 202 || current.completed) {
          break;
        }
      }
    }

    if (current.job?.status === "failed") {
      return {
        ok: false,
        bundle: current,
        errorMessage:
          current.job.error_message ||
          "Official source research could not complete. Please retry or refine your application details.",
        requirementsFound: current.requirements.length,
      };
    }

    return {
      ok: true,
      bundle: current,
      errorMessage: null,
      requirementsFound: current.requirements.length,
    };
  } catch (err) {
    return {
      ok: false,
      bundle: null,
      errorMessage:
        err instanceof Error
          ? err.message
          : "Unable to start official source research. Please try again.",
      requirementsFound: 0,
    };
  }
}

export interface ResearchReadinessStats {
  requiredTotal: number;
  verifiedSourcesCount: number;
  conflictingCount: number;
  unverifiedCount: number;
  missingCount: number;
  obtainingCount: number;
  availableUnverifiedCount: number;
  uploadedCount: number;
  savedForLaterCount: number;
}

/**
 * Computes strictly real, deterministic readiness counts from researched
 * requirements. Clicking "Mark as already available" never inflates verified
 * document counts.
 */
export function computeResearchReadiness(
  requirements: readonly ResearchRequirementDto[],
): ResearchReadinessStats {
  const active = requirements.filter(
    (r) => r.requirement_scope !== "not_applicable",
  );
  const mandatory = active.filter(
    (r) => r.requirement_scope === "required_for_all",
  );

  return {
    requiredTotal: mandatory.length,
    verifiedSourcesCount: active.filter(
      (r) => r.verification_status === "verified",
    ).length,
    conflictingCount: active.filter(
      (r) => r.verification_status === "conflicting",
    ).length,
    unverifiedCount: active.filter(
      (r) =>
        r.verification_status === "unverified" ||
        r.verification_status === "needs_human_review" ||
        r.verification_status === "outdated",
    ).length,
    missingCount: mandatory.filter(
      (r) => r.user_tracking_status === "missing",
    ).length,
    obtainingCount: active.filter(
      (r) => r.user_tracking_status === "obtaining",
    ).length,
    availableUnverifiedCount: active.filter(
      (r) => r.user_tracking_status === "already_available",
    ).length,
    uploadedCount: active.filter(
      (r) => r.user_tracking_status === "uploaded",
    ).length,
    savedForLaterCount: active.filter(
      (r) => r.user_tracking_status === "saved_for_later",
    ).length,
  };
}

export function groupRequirementsByScope(
  requirements: readonly ResearchRequirementDto[],
): Record<RequirementScope, ResearchRequirementDto[]> {
  return {
    required_for_all: requirements.filter(
      (r) => r.requirement_scope === "required_for_all",
    ),
    conditional: requirements.filter(
      (r) => r.requirement_scope === "conditional",
    ),
    optional: requirements.filter((r) => r.requirement_scope === "optional"),
    not_applicable: requirements.filter(
      (r) => r.requirement_scope === "not_applicable",
    ),
  };
}

export function verificationStatusMeta(status: RequirementVerificationStatus): {
  label: string;
  tone: "ok" | "warn" | "bad" | "neutral";
} {
  switch (status) {
    case "verified":
      return { label: "VERIFIED", tone: "ok" };
    case "partially_verified":
      return { label: "PARTIALLY VERIFIED", tone: "warn" };
    case "conflicting":
      return { label: "CONFLICTING", tone: "bad" };
    case "outdated":
      return { label: "OUTDATED", tone: "warn" };
    case "needs_human_review":
      return { label: "NEEDS HUMAN REVIEW", tone: "warn" };
    default:
      return { label: "UNVERIFIED", tone: "neutral" };
  }
}

export function scopeLabel(scope: RequirementScope): string {
  switch (scope) {
    case "required_for_all":
      return "Required for everyone";
    case "conditional":
      return "Required in specific circumstances";
    case "optional":
      return "Optional or recommended";
    case "not_applicable":
      return "Not applicable";
  }
}

export interface UserFriendlyResearchStatus {
  label: string;
  message: string;
  isInProgress: boolean;
  isComplete: boolean;
  tone: "ok" | "warn" | "bad" | "info";
}

/**
 * Translates internal research job states into calm, plain-language messaging
 * without exposing queue names, extraction stages, or pipeline terminology.
 */
export function formatUserFriendlyResearchStatus(
  status: ResearchJobStatus,
): UserFriendlyResearchStatus {
  switch (status) {
    case "queued":
      return {
        label: "Preparing guide",
        message: "Getting ready to look up official guidelines for you.",
        isInProgress: true,
        isComplete: false,
        tone: "info",
      };
    case "searching":
      return {
        label: "Finding official sources",
        message: "Looking up official guidelines and application portals.",
        isInProgress: true,
        isComplete: false,
        tone: "info",
      };
    case "extracting":
    case "analyzing":
    case "verifying":
    case "generating_document_guides":
      return {
        label: "Reviewing requirements",
        message:
          "Checking eligibility, required documents, fees, and steps against official pages.",
        isInProgress: true,
        isComplete: false,
        tone: "info",
      };
    case "completed":
      return {
        label: "Summary ready",
        message:
          "Review the verified details below, plus any items that need confirmation.",
        isInProgress: false,
        isComplete: true,
        tone: "ok",
      };
    case "partially_completed":
      return {
        label: "Needs review",
        message:
          "Some official pages could not be read automatically. Double-check any unconfirmed details below.",
        isInProgress: false,
        isComplete: true,
        tone: "warn",
      };
    case "failed":
      return {
        label: "Couldn't complete",
        message:
          "We could not finish looking up official sources. You can try again or add an official link.",
        isInProgress: false,
        isComplete: false,
        tone: "bad",
      };
    case "cancelled":
      return {
        label: "Stopped",
        message: "This lookup was stopped before it finished.",
        isInProgress: false,
        isComplete: false,
        tone: "warn",
      };
  }
}

export interface SourceVerificationBadge {
  label: string;
  tone: "ok" | "warn" | "bad" | "neutral";
  isVerified: boolean;
}

function normalizeSourceUrl(raw: string | null | undefined): string {
  if (!raw) return "";
  try {
    const u = new URL(raw.trim());
    u.hash = "";
    return u.toString().replace(/\/+$/, "").toLowerCase();
  } catch {
    return raw.trim().replace(/\/+$/, "").toLowerCase();
  }
}

/**
 * Derives an honest source verification badge strictly from requirement
 * evidence — NEVER marks a source verified merely because `authority_tier === 1`.
 */
export function deriveSourceVerificationBadge(
  source: Pick<ResearchSourceDto, "url" | "scrape_status">,
  requirements: readonly ResearchRequirementDto[],
): SourceVerificationBadge {
  const srcKey = normalizeSourceUrl(source.url);
  let hasVerifiedEvidence = false;
  let hasConflict = false;
  let hasOutdated = false;
  let hasPartial = false;

  for (const req of requirements) {
    const matchesOfficial =
      normalizeSourceUrl(req.official_source_url) === srcKey;
    const matchedEv = (req.supporting_evidence ?? []).some(
      (ev) => normalizeSourceUrl(ev.sourceUrl) === srcKey,
    );
    const verifiedEv = (req.supporting_evidence ?? []).some(
      (ev) =>
        normalizeSourceUrl(ev.sourceUrl) === srcKey &&
        ev.verifiedInScrapedContent === true,
    );

    if (!matchesOfficial && !matchedEv) continue;

    if (req.verification_status === "conflicting") {
      hasConflict = true;
    } else if (req.verification_status === "outdated") {
      hasOutdated = true;
    } else if (
      req.verification_status === "verified" &&
      (verifiedEv || matchesOfficial)
    ) {
      hasVerifiedEvidence = true;
    } else if (
      req.verification_status === "partially_verified" ||
      req.verification_status === "needs_human_review"
    ) {
      hasPartial = true;
    }
  }

  if (hasConflict) {
    return { label: "Conflicting details", tone: "bad", isVerified: false };
  }
  if (hasOutdated) {
    return { label: "May be outdated", tone: "warn", isVerified: false };
  }
  if (hasVerifiedEvidence) {
    return { label: "Verified", tone: "ok", isVerified: true };
  }
  if (hasPartial) {
    return { label: "Needs review", tone: "warn", isVerified: false };
  }
  if (source.scrape_status === "scraped" || source.scrape_status === "cached") {
    return { label: "Unverified", tone: "neutral", isVerified: false };
  }
  if (
    source.scrape_status === "blocked" ||
    source.scrape_status === "rate_limited" ||
    source.scrape_status === "timeout" ||
    source.scrape_status === "failed"
  ) {
    return { label: "Not readable", tone: "neutral", isVerified: false };
  }
  return { label: "Unverified", tone: "neutral", isVerified: false };
}

/**
 * Selects the 2–3 most relevant authoritative sources by default while keeping
 * every remaining source available inside an expandable section.
 */
export function selectPrimaryResearchSources(
  sources: readonly ResearchSourceDto[],
  requirements: readonly ResearchRequirementDto[],
  limit = 3,
): {
  primary: ResearchSourceDto[];
  remaining: ResearchSourceDto[];
} {
  const safeLimit = Math.max(2, Math.min(3, limit));
  const scored = sources.map((source, index) => {
    const badge = deriveSourceVerificationBadge(source, requirements);
    const readable =
      source.scrape_status === "scraped" || source.scrape_status === "cached";
    const evidenceRank = badge.isVerified
      ? 0
      : badge.tone === "bad"
        ? 1
        : badge.tone === "warn"
          ? 2
          : readable
            ? 3
            : 4;
    return {
      source,
      index,
      evidenceRank,
      tier: source.authority_tier ?? 6,
    };
  });

  scored.sort((a, b) => {
    if (a.evidenceRank !== b.evidenceRank) {
      return a.evidenceRank - b.evidenceRank;
    }
    if (a.tier !== b.tier) {
      return a.tier - b.tier;
    }
    return a.index - b.index;
  });

  const sorted = scored.map((item) => item.source);
  return {
    primary: sorted.slice(0, safeLimit),
    remaining: sorted.slice(safeLimit),
  };
}

export function formatFriendlySourceKind(
  kind: ResearchSourceDto["source_kind"],
): string {
  switch (kind) {
    case "official_government":
      return "Official government";
    case "official_institution":
      return "Official institution";
    case "official_portal":
      return "Official portal";
    case "issuing_authority":
      return "Issuing authority";
    case "recognized_organization":
      return "Recognized organization";
    default:
      return "Reference";
  }
}

export function formatFriendlyHistoryTitle(
  categorySlug: string,
  applicationSummary?: { eligibilitySummary?: string } | null,
): string {
  const summary = applicationSummary?.eligibilitySummary?.trim();
  if (summary) {
    return summary.length > 72 ? `${summary.slice(0, 71).trimEnd()}…` : summary;
  }
  const labels: Record<string, string> = {
    "scholarship-application": "Scholarship lookup",
    "university-admission": "University admission lookup",
    "government-scheme": "Government scheme lookup",
    "government-certificate": "Government certificate lookup",
    "job-internship": "Job or internship lookup",
    "grant-fellowship": "Grant or fellowship lookup",
    "hackathon-competition": "Competition lookup",
    "tender-business": "Business or tender lookup",
    "visa-study-abroad": "Visa or study abroad lookup",
    "other-application": "Application lookup",
  };
  return labels[categorySlug] ?? "Application lookup";
}

export interface CreateApplicationFromResearchContext {
  researchJobId: string;
  suggestedTitle: string;
  categorySlug: string;
  eligibleRequirementCount: number;
}

export interface ResearchImportOutcome {
  ok: boolean;
  importedCount: number;
  newlyImportedCount: number;
  skippedExistingCount: number;
  boundApplicationId: string | null;
  errorMessage: string | null;
}

/**
 * Links a standalone (or matching) research job to a newly created application
 * and idempotently imports all eligible requirements as `proposed` drafts.
 */
export async function importResearchIntoNewApplication(params: {
  jobId: string;
  applicationId: string;
  promoteFn: (args: {
    jobId: string;
    applicationId: string;
  }) => Promise<{
    promotedCount: number;
    newlyImportedCount?: number;
    skippedExistingCount?: number;
    boundApplicationId?: string;
    links: Array<{
      researchRequirementId: string;
      applicationRequirementId: string;
      code: string;
    }>;
  }>;
}): Promise<ResearchImportOutcome> {
  try {
    const res = await params.promoteFn({
      jobId: params.jobId,
      applicationId: params.applicationId,
    });
    const newlyImportedCount =
      typeof res.newlyImportedCount === "number"
        ? res.newlyImportedCount
        : res.promotedCount;
    const skippedExistingCount =
      typeof res.skippedExistingCount === "number"
        ? res.skippedExistingCount
        : 0;
    return {
      ok: true,
      importedCount: res.promotedCount,
      newlyImportedCount,
      skippedExistingCount,
      boundApplicationId: res.boundApplicationId ?? params.applicationId,
      errorMessage: null,
    };
  } catch (err) {
    return {
      ok: false,
      importedCount: 0,
      newlyImportedCount: 0,
      skippedExistingCount: 0,
      boundApplicationId: null,
      errorMessage:
        err instanceof Error
          ? err.message
          : "Unable to link research and import requirements. You can retry safely.",
    };
  }
}
