import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  computeResearchReadiness,
  deriveSourceVerificationBadge,
  evaluateClientIntakeReadiness,
  formatUserFriendlyResearchStatus,
  groupRequirementsByScope,
  importResearchIntoNewApplication,
  resolveResearchCtaState,
  runResearchWorkflow,
  selectPrimaryResearchSources,
  verificationStatusMeta,
} from "./readiness";
import type {
  IntakeConversationDto,
  ResearchBundleResponse,
  ResearchRequirementDto,
  ResearchSourceDto,
} from "./types";

function makeReq(
  overrides: Partial<ResearchRequirementDto>,
): ResearchRequirementDto {
  return {
    id: overrides.id ?? "r1",
    research_job_id: "j1",
    code: overrides.code ?? "income_certificate",
    claim_title: "Income Certificate",
    document_name: "Income Certificate",
    description: "Proof of annual family income.",
    why_required: "Establishes income eligibility.",
    requirement_scope: overrides.requirement_scope ?? "required_for_all",
    condition_explanation: null,
    required_document_type: "income_certificate",
    accepted_formats: ["application/pdf"],
    validity_guidance: null,
    issuing_authority: "Revenue Department",
    verification_status: overrides.verification_status ?? "verified",
    verification_reason: "Matched official portal.",
    conflict_notes: null,
    official_source_url:
      overrides.official_source_url !== undefined
        ? overrides.official_source_url
        : "https://example.gov.in",
    supporting_evidence: overrides.supporting_evidence ?? [],
    cross_check_count: 1,
    acquisition_guide: {},
    user_tracking_status: overrides.user_tracking_status ?? "missing",
  };
}

describe("computeResearchReadiness", () => {
  it("computes real counts and never conflates already_available with verified or uploaded", () => {
    const reqs = [
      makeReq({ id: "1", verification_status: "verified", user_tracking_status: "missing" }),
      makeReq({
        id: "2",
        verification_status: "conflicting",
        user_tracking_status: "already_available",
      }),
      makeReq({
        id: "3",
        requirement_scope: "optional",
        verification_status: "unverified",
        user_tracking_status: "saved_for_later",
      }),
      makeReq({
        id: "4",
        requirement_scope: "not_applicable",
        verification_status: "verified",
        user_tracking_status: "missing",
      }),
    ];

    const stats = computeResearchReadiness(reqs);
    assert.equal(stats.requiredTotal, 2);
    assert.equal(stats.verifiedSourcesCount, 1);
    assert.equal(stats.conflictingCount, 1);
    assert.equal(stats.unverifiedCount, 1);
    assert.equal(stats.missingCount, 1);
    assert.equal(stats.availableUnverifiedCount, 1);
    assert.equal(stats.uploadedCount, 0);
    assert.equal(stats.savedForLaterCount, 1);
  });

  it("groups requirements cleanly by scope and maps verification labels", () => {
    const grouped = groupRequirementsByScope([
      makeReq({ id: "1", requirement_scope: "required_for_all" }),
      makeReq({ id: "2", requirement_scope: "conditional" }),
      makeReq({ id: "3", requirement_scope: "optional" }),
    ]);
    assert.equal(grouped.required_for_all.length, 1);
    assert.equal(grouped.conditional.length, 1);
    assert.equal(grouped.optional.length, 1);
    assert.equal(verificationStatusMeta("conflicting").label, "CONFLICTING");
  });
});

function makeConversation(
  overrides: Partial<IntakeConversationDto>,
): IntakeConversationDto {
  return {
    id: overrides.id ?? "conv-1",
    title: overrides.title ?? "PAN Card — India",
    category_slug: overrides.category_slug ?? "government-certificate",
    intake_context: overrides.intake_context ?? {},
    messages: overrides.messages ?? [],
    missing_fields: overrides.missing_fields ?? [],
    ready_for_research: overrides.ready_for_research ?? false,
    status: overrides.status ?? "active",
    updated_at: "2026-12-30T14:00:00Z",
  };
}

describe("evaluateClientIntakeReadiness", () => {
  it("PAN Card + Indian citizen residing in India is readyForResearch even when server marks stateOrRegion missing", () => {
    const conv = makeConversation({
      category_slug: "government-certificate",
      intake_context: {
        categorySlug: "government-certificate",
        applicationName: "PAN Card",
        country: "India",
        specialCircumstances: "Indian citizen residing in India",
      },
      missing_fields: [{ key: "stateOrRegion", label: "State / region" }],
      ready_for_research: false,
    });

    const evalRes = evaluateClientIntakeReadiness(conv);
    assert.equal(evalRes.readyForResearch, true);
    assert.deepEqual(evalRes.missingFields, []);
    assert.deepEqual(evalRes.optionalFields, []);
  });

  it("blocks research when genuinely required information is missing (applicationName, country, or state-specific certificate state)", () => {
    const noName = evaluateClientIntakeReadiness(
      makeConversation({
        intake_context: { country: "India" },
        ready_for_research: false,
      }),
    );
    assert.equal(noName.readyForResearch, false);
    assert.equal(noName.missingFields[0].key, "applicationName");

    const noCountry = evaluateClientIntakeReadiness(
      makeConversation({
        intake_context: { applicationName: "PAN Card" },
        ready_for_research: false,
      }),
    );
    assert.equal(noCountry.readyForResearch, false);
    assert.ok(noCountry.missingFields.some((f) => f.key === "country"));

    const stateCertNoState = evaluateClientIntakeReadiness(
      makeConversation({
        category_slug: "government-certificate",
        intake_context: {
          categorySlug: "government-certificate",
          applicationName: "Income Certificate",
          country: "India",
        },
        missing_fields: [{ key: "stateOrRegion", label: "State / region" }],
        ready_for_research: false,
      }),
    );
    assert.equal(stateCertNoState.readyForResearch, false);
    assert.ok(
      stateCertNoState.missingFields.some((f) => f.key === "stateOrRegion"),
    );
  });

  it("treats stateOrRegion as optional for college-specific scholarships and applications with an official URL", () => {
    const collegeScholarship = evaluateClientIntakeReadiness(
      makeConversation({
        category_slug: "scholarship-application",
        intake_context: {
          categorySlug: "scholarship-application",
          applicationName: "NSRIT Scholarship",
          organization: "NSRIT",
          country: "India",
        },
        missing_fields: [{ key: "stateOrRegion", label: "State / region" }],
        ready_for_research: false,
      }),
    );
    assert.equal(collegeScholarship.readyForResearch, true);
    assert.deepEqual(collegeScholarship.missingFields, []);
    assert.equal(collegeScholarship.optionalFields[0]?.key, "stateOrRegion");

    const withOfficialUrl = evaluateClientIntakeReadiness(
      makeConversation({
        category_slug: "government-certificate",
        intake_context: {
          categorySlug: "government-certificate",
          applicationName: "Income Certificate",
          officialUrl: "https://ap.meeseva.gov.in/",
        },
        missing_fields: [
          { key: "country", label: "Country" },
          { key: "stateOrRegion", label: "State / region" },
        ],
        ready_for_research: false,
      }),
    );
    assert.equal(withOfficialUrl.readyForResearch, true);
    assert.deepEqual(withOfficialUrl.missingFields, []);
  });

  it("keeps CTA visibility and missingFields mutually exclusive (null conversation not ready)", () => {
    const empty = evaluateClientIntakeReadiness(null);
    assert.equal(empty.readyForResearch, false);
    assert.deepEqual(empty.missingFields, []);
  });
});

describe("runResearchWorkflow", () => {
  it("submits conversationId to /research/start, follows 202 continuation steps, and returns completed bundle", async () => {
    const called: string[] = [];
    const stepBundle: ResearchBundleResponse = {
      job: {
        id: "job-1",
        application_id: null,
        conversation_id: "conv-1",
        research_version: 1,
        category_slug: "government-certificate",
        status: "completed",
        progress_summary: "Done",
        application_summary: {},
        error_code: null,
        error_message: null,
        created_at: "2026-12-30T14:00:00Z",
        updated_at: "2026-12-30T14:01:00Z",
        completed_at: "2026-12-30T14:01:00Z",
      },
      sources: [],
      requirements: [makeReq({ id: "req-pan", code: "proof_of_identity" })],
      completed: true,
    };

    const result = await runResearchWorkflow({
      conversationId: "conv-1",
      startResearchFn: async ({ conversationId }) => {
        called.push(`start:${conversationId}`);
        return {
          status: 202,
          bundle: {
            ...stepBundle,
            job: { ...stepBundle.job!, status: "queued" },
            requirements: [],
            completed: false,
          },
        };
      },
      stepResearchFn: async (jobId) => {
        called.push(`step:${jobId}`);
        return { status: 200, bundle: stepBundle };
      },
    });

    assert.deepEqual(called, ["start:conv-1", "step:job-1"]);
    assert.equal(result.ok, true);
    assert.equal(result.requirementsFound, 1);
    assert.equal(result.errorMessage, null);
  });

  it("surfaces backend errors and failed research jobs honestly without fabricating success", async () => {
    const thrown = await runResearchWorkflow({
      conversationId: "conv-1",
      startResearchFn: async () => {
        throw new Error("SERPAPI_API_KEY is not configured.");
      },
      stepResearchFn: async () => {
        throw new Error("should not be called");
      },
    });
    assert.equal(thrown.ok, false);
    assert.equal(thrown.bundle, null);
    assert.match(thrown.errorMessage ?? "", /SERPAPI_API_KEY/);

    const failedJob = await runResearchWorkflow({
      conversationId: "conv-1",
      startResearchFn: async () => ({
        status: 200,
        bundle: {
          job: {
            id: "job-fail",
            application_id: null,
            conversation_id: "conv-1",
            research_version: 1,
            category_slug: "government-certificate",
            status: "failed",
            progress_summary: "Failed",
            application_summary: {},
            error_code: "SEARCH_FAILED",
            error_message: "No official sources could be discovered.",
            created_at: "2026-12-30T14:00:00Z",
            updated_at: "2026-12-30T14:01:00Z",
            completed_at: null,
          },
          sources: [],
          requirements: [],
        },
      }),
      stepResearchFn: async () => {
        throw new Error("should not be called");
      },
    });
    assert.equal(failedJob.ok, false);
    assert.equal(
      failedJob.errorMessage,
      "No official sources could be discovered.",
    );
  });
});

function makeSource(
  overrides: Partial<ResearchSourceDto>,
): ResearchSourceDto {
  return {
    id: overrides.id ?? "src-1",
    url: overrides.url ?? "https://example.gov.in/guide",
    domain: overrides.domain ?? "example.gov.in",
    title: overrides.title ?? "Official Guide",
    snippet: "",
    source_kind: overrides.source_kind ?? "official_government",
    authority_tier: overrides.authority_tier ?? 1,
    scrape_status: overrides.scrape_status ?? "scraped",
    last_updated_text: null,
    error_reason: null,
  };
}

describe("user-facing research status & source ranking helpers", () => {
  it("never exposes internal pipeline/queue labels in friendly status text", () => {
    const internalStates = [
      "queued",
      "searching",
      "extracting",
      "analyzing",
      "verifying",
      "generating_document_guides",
      "partially_completed",
    ] as const;

    for (const s of internalStates) {
      const ui = formatUserFriendlyResearchStatus(s);
      assert.doesNotMatch(
        `${ui.label} ${ui.message}`,
        /\b(?:queued|extracting|analyzing|generating_document_guides|partially_completed|tier\s+\d|scraped)\b/i,
      );
    }
  });

  it("never marks a Tier 1 source Verified without actual verified requirement evidence", () => {
    const tier1Unbacked = makeSource({
      id: "t1",
      url: "https://unbacked.gov.in/info",
      authority_tier: 1,
      scrape_status: "scraped",
    });
    const badge = deriveSourceVerificationBadge(tier1Unbacked, []);
    assert.equal(badge.isVerified, false);
    assert.equal(badge.label, "Unverified");

    const tier1Blocked = makeSource({
      id: "t1-b",
      url: "https://blocked.gov.in/info",
      authority_tier: 1,
      scrape_status: "blocked",
    });
    assert.equal(
      deriveSourceVerificationBadge(tier1Blocked, []).label,
      "Not readable",
    );
  });

  it("surfaces conflicting and outdated source statuses and prioritizes top 2–3 authoritative sources", () => {
    const verifiedSrc = makeSource({
      id: "s-ver",
      url: "https://verified.gov.in/docs",
      authority_tier: 1,
    });
    const conflictSrc = makeSource({
      id: "s-conf",
      url: "https://conflict.gov.in/fees",
      authority_tier: 2,
    });
    const extra1 = makeSource({
      id: "s-extra-1",
      url: "https://extra1.example.org/a",
      authority_tier: 4,
      scrape_status: "scraped",
    });
    const extra2 = makeSource({
      id: "s-extra-2",
      url: "https://extra2.example.org/b",
      authority_tier: 5,
      scrape_status: "failed",
    });
    const reqs = [
      makeReq({
        id: "r-ver",
        verification_status: "verified",
        official_source_url: "https://verified.gov.in/docs",
      }),
      makeReq({
        id: "r-conf",
        verification_status: "conflicting",
        official_source_url: "https://conflict.gov.in/fees",
      }),
    ];

    assert.equal(
      deriveSourceVerificationBadge(verifiedSrc, reqs).label,
      "Verified",
    );
    assert.equal(
      deriveSourceVerificationBadge(conflictSrc, reqs).label,
      "Conflicting details",
    );

    const { primary, remaining } = selectPrimaryResearchSources(
      [extra2, extra1, conflictSrc, verifiedSrc],
      reqs,
      3,
    );
    assert.equal(primary.length, 3);
    assert.equal(remaining.length, 1);
    assert.equal(primary[0].id, "s-ver");
    assert.equal(primary[1].id, "s-conf");
    assert.equal(remaining[0].id, "s-extra-2");
  });
});

describe("resolveResearchCtaState (AI-controlled structured readiness gate)", () => {
  it("hides CTA when AI says ready_for_research=false even if required fields are populated", () => {
    const conv = makeConversation({
      intake_context: {
        categorySlug: "government-certificate",
        applicationName: "PAN Card",
        country: "India",
      },
      ready_for_research: false,
    });
    const state = resolveResearchCtaState({
      conversation: conv,
      readinessSignal: {
        ready_for_research: false,
        missing_fields: [],
        optional_fields: [],
        readiness_reason: "Need to confirm whether this is a new PAN or correction.",
      },
      hasFollowUpQuestions: false,
      isResearchStarting: false,
      isResearchActiveForConversation: false,
      detailsChangedPendingReassessment: false,
    });
    assert.equal(state.showCta, false);
    assert.equal(state.readyForResearch, false);
  });

  it("hides CTA while AI is asking follow-up questions", () => {
    const conv = makeConversation({
      intake_context: { applicationName: "PAN Card", country: "India" },
      ready_for_research: true,
    });
    const state = resolveResearchCtaState({
      conversation: conv,
      readinessSignal: {
        ready_for_research: true,
        missing_fields: [],
        optional_fields: [],
        readiness_reason: "Almost ready.",
      },
      hasFollowUpQuestions: true,
      isResearchStarting: false,
      isResearchActiveForConversation: false,
      detailsChangedPendingReassessment: false,
    });
    assert.equal(state.showCta, false);
  });

  it("shows CTA when AI explicitly confirms ready_for_research=true with no missing fields or follow-ups", () => {
    const conv = makeConversation({
      intake_context: { applicationName: "PAN Card", country: "India" },
      ready_for_research: true,
    });
    const state = resolveResearchCtaState({
      conversation: conv,
      readinessSignal: {
        ready_for_research: true,
        missing_fields: [],
        optional_fields: [{ key: "stateOrRegion", label: "State / region" }],
        readiness_reason: "PAN card is a national application in India.",
      },
      hasFollowUpQuestions: false,
      isResearchStarting: false,
      isResearchActiveForConversation: false,
      detailsChangedPendingReassessment: false,
    });
    assert.equal(state.showCta, true);
    assert.equal(state.optionalFields[0]?.key, "stateOrRegion");
  });

  it("hides CTA once research begins or after user edits details pending reassessment", () => {
    const conv = makeConversation({
      intake_context: { applicationName: "PAN Card", country: "India" },
      ready_for_research: true,
    });
    const signal = {
      ready_for_research: true,
      missing_fields: [],
      optional_fields: [],
      readiness_reason: "Ready.",
    };

    assert.equal(
      resolveResearchCtaState({
        conversation: conv,
        readinessSignal: signal,
        hasFollowUpQuestions: false,
        isResearchStarting: true,
        isResearchActiveForConversation: false,
        detailsChangedPendingReassessment: false,
      }).showCta,
      false,
    );
    assert.equal(
      resolveResearchCtaState({
        conversation: conv,
        readinessSignal: signal,
        hasFollowUpQuestions: false,
        isResearchStarting: false,
        isResearchActiveForConversation: true,
        detailsChangedPendingReassessment: false,
      }).showCta,
      false,
    );
    assert.equal(
      resolveResearchCtaState({
        conversation: conv,
        readinessSignal: signal,
        hasFollowUpQuestions: false,
        isResearchStarting: false,
        isResearchActiveForConversation: false,
        detailsChangedPendingReassessment: true,
      }).showCta,
      false,
    );
  });

  it("enforces mutually exclusive lifecycle phases (ready -> researching -> completed / failed) and restores from persisted jobs", () => {
    const conv = makeConversation({
      intake_context: { applicationName: "PAN Card", country: "India" },
      ready_for_research: true,
    });
    const signal = {
      ready_for_research: true,
      missing_fields: [],
      optional_fields: [],
      readiness_reason: "Ready.",
    };

    // READY
    const ready = resolveResearchCtaState({
      conversation: conv,
      readinessSignal: signal,
      hasFollowUpQuestions: false,
      isResearchStarting: false,
      isResearchActiveForConversation: false,
      detailsChangedPendingReassessment: false,
    });
    assert.equal(ready.phase, "ready");
    assert.equal(ready.showCta, true);

    // RESEARCHING (in-flight / restored from persisted queued/searching job)
    const researching = resolveResearchCtaState({
      conversation: conv,
      readinessSignal: signal,
      hasFollowUpQuestions: false,
      isResearchStarting: false,
      isResearchActiveForConversation: false,
      detailsChangedPendingReassessment: false,
      latestJobForConversation: {
        id: "job-1",
        status: "searching",
        error_message: null,
      },
    });
    assert.equal(researching.phase, "researching");
    assert.equal(researching.showCta, false);
    assert.ok(researching.progressMessage);

    // COMPLETED (button stays permanently hidden after refresh)
    const completed = resolveResearchCtaState({
      conversation: conv,
      readinessSignal: signal,
      hasFollowUpQuestions: false,
      isResearchStarting: false,
      isResearchActiveForConversation: false,
      detailsChangedPendingReassessment: false,
      latestJobForConversation: {
        id: "job-1",
        status: "completed",
        error_message: null,
      },
      completedRequirementsCount: 5,
    });
    assert.equal(completed.phase, "completed");
    assert.equal(completed.showCta, false);
    assert.equal(completed.completedRequirementsCount, 5);

    // FAILED (no false success, explicit error message for retry action)
    const failed = resolveResearchCtaState({
      conversation: conv,
      readinessSignal: signal,
      hasFollowUpQuestions: false,
      isResearchStarting: false,
      isResearchActiveForConversation: false,
      detailsChangedPendingReassessment: false,
      latestJobForConversation: {
        id: "job-1",
        status: "failed",
        error_message: "Search provider unavailable.",
      },
    });
    assert.equal(failed.phase, "failed");
    assert.equal(failed.showCta, false);
    assert.equal(failed.errorMessage, "Search provider unavailable.");

    // DETAILS CHANGED after completion -> hidden pending reassessment
    const reassessing = resolveResearchCtaState({
      conversation: conv,
      readinessSignal: {
        ready_for_research: false,
        missing_fields: [],
        optional_fields: [],
        readiness_reason: "Details changed.",
      },
      hasFollowUpQuestions: false,
      isResearchStarting: false,
      isResearchActiveForConversation: false,
      detailsChangedPendingReassessment: true,
      latestJobForConversation: {
        id: "job-1",
        status: "completed",
        error_message: null,
      },
    });
    assert.equal(reassessing.phase, "hidden");
    assert.equal(reassessing.showCta, false);
  });
});

describe("importResearchIntoNewApplication", () => {
  it("1–4 & 10: imports multiple requirements idempotently and handles empty research results cleanly", async () => {
    const okRes = await importResearchIntoNewApplication({
      jobId: "job-pan",
      applicationId: "app-pan",
      promoteFn: async () => ({
        promotedCount: 3,
        newlyImportedCount: 3,
        skippedExistingCount: 0,
        boundApplicationId: "app-pan",
        links: [
          { researchRequirementId: "r1", applicationRequirementId: "a1", code: "poi" },
          { researchRequirementId: "r2", applicationRequirementId: "a2", code: "poa" },
          { researchRequirementId: "r3", applicationRequirementId: "a3", code: "dob" },
        ],
      }),
    });
    assert.equal(okRes.ok, true);
    assert.equal(okRes.importedCount, 3);
    assert.equal(okRes.newlyImportedCount, 3);
    assert.equal(okRes.skippedExistingCount, 0);
    assert.equal(okRes.boundApplicationId, "app-pan");

    const retryRes = await importResearchIntoNewApplication({
      jobId: "job-pan",
      applicationId: "app-pan",
      promoteFn: async () => ({
        promotedCount: 3,
        newlyImportedCount: 0,
        skippedExistingCount: 3,
        boundApplicationId: "app-pan",
        links: [
          { researchRequirementId: "r1", applicationRequirementId: "a1", code: "poi" },
          { researchRequirementId: "r2", applicationRequirementId: "a2", code: "poa" },
          { researchRequirementId: "r3", applicationRequirementId: "a3", code: "dob" },
        ],
      }),
    });
    assert.equal(retryRes.ok, true);
    assert.equal(retryRes.newlyImportedCount, 0);
    assert.equal(retryRes.skippedExistingCount, 3);

    const emptyRes = await importResearchIntoNewApplication({
      jobId: "job-empty",
      applicationId: "app-empty",
      promoteFn: async () => ({
        promotedCount: 0,
        newlyImportedCount: 0,
        skippedExistingCount: 0,
        boundApplicationId: "app-empty",
        links: [],
      }),
    });
    assert.equal(emptyRes.ok, true);
    assert.equal(emptyRes.importedCount, 0);
  });

  it("9: surfaces partial/failed import errors cleanly for safe retry", async () => {
    const failed = await importResearchIntoNewApplication({
      jobId: "job-pan",
      applicationId: "app-pan",
      promoteFn: async () => {
        throw new Error(
          "Imported requirements, but 1 link(s) could not be saved. Retry safely to complete linking.",
        );
      },
    });
    assert.equal(failed.ok, false);
    assert.match(failed.errorMessage ?? "", /Retry safely/);
    assert.equal(failed.boundApplicationId, null);
  });
});
