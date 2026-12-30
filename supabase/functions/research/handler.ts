import type { SupabaseClient } from "@supabase/supabase-js";
import { type AuthResult, requireAuthenticatedUser } from "../_shared/auth.ts";
import { handleCorsPreflight } from "../_shared/cors.ts";
import type { GeminiClientDeps } from "../_shared/gemini_client.ts";
import {
  enforceGeminiRateLimit,
  type RateLimitEnforceFn,
} from "../_shared/rate_limit.ts";
import {
  analyzeAndVerifySources,
  type ScrapedSourceForVerification,
} from "../_shared/research_pipeline.ts";
import {
  reconstructReplacementChains,
  type ReplacementDocumentRow,
} from "../_shared/replacement_history.ts";
import {
  type MatchableDocument,
  type MatchableRequirement,
  matchDocumentsToRequirements,
} from "../_shared/requirement_matcher.ts";
import {
  type ApplicationIntakeContext,
  type ResearchJobStatus,
  type UserTrackingStatus,
} from "../_shared/research_types.ts";
import { errorResponse, jsonResponse } from "../_shared/response.ts";
import {
  isScraperApiConfigured,
  scrapePageWithScraperApi,
  type ScraperClientDeps,
} from "../_shared/scraper_client.ts";
import {
  buildResearchQueries,
  isSerpApiConfigured,
  rankAndDeduplicateSources,
  searchWithSerpApi,
  type SerpClientDeps,
} from "../_shared/serp_client.ts";
import { createServiceRoleClient } from "../_shared/service_client.ts";
import { isValidUuid, parseJsonBody } from "../_shared/validation.ts";

export interface ResearchHandlerDeps {
  authenticateFn?: (req: Request) => Promise<AuthResult>;
  serviceClientFactory?: () => SupabaseClient;
  rateLimitFn?: RateLimitEnforceFn;
  serp?: SerpClientDeps;
  scraper?: ScraperClientDeps;
  gemini?: GeminiClientDeps;
}

const MAX_SCRAPE_PER_STEP = 3;
const MAX_SOURCES_TO_KEEP = 8;
const CACHE_TTL_HOURS = 24;

const VALID_TRACKING_STATUSES = new Set<UserTrackingStatus>([
  "missing",
  "already_available",
  "obtaining",
  "uploaded",
  "saved_for_later",
]);

function normalizeIdempotencyHash(input: string): Promise<string> {
  return crypto.subtle
    .digest("SHA-256", new TextEncoder().encode(input))
    .then((buf) =>
      [...new Uint8Array(buf)]
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("")
        .slice(0, 40)
    );
}

function resolveRouteSuffix(req: Request): string {
  const pathname = new URL(req.url).pathname.replace(/\/+$/, "");
  const marker = "/research";
  const idx = pathname.indexOf(marker);
  if (idx === -1) return "";
  return pathname.slice(idx + marker.length);
}

function mapJobStatusAfterScrape(
  scrapedCount: number,
  failedCount: number,
): ResearchJobStatus {
  if (scrapedCount === 0 && failedCount > 0) {
    return "partially_completed";
  }
  return "analyzing";
}

function getMissingProviders(deps: ResearchHandlerDeps): string[] {
  const missing: string[] = [];
  if (!isSerpApiConfigured(deps.serp?.apiKey)) {
    missing.push("SERPAPI_API_KEY");
  }
  if (!isScraperApiConfigured(deps.scraper?.apiKey)) {
    missing.push("SCRAPERAPI_API_KEY");
  }
  return missing;
}

async function loadJobBundle(
  authClient: SupabaseClient,
  userId: string,
  jobId: string,
) {
  const [
    { data: job, error: jobErr },
    { data: sources },
    { data: requirements },
  ] = await Promise.all([
    authClient
      .from("research_jobs")
      .select("*")
      .eq("id", jobId)
      .eq("user_id", userId)
      .maybeSingle(),
    authClient
      .from("research_sources")
      .select("*")
      .eq("research_job_id", jobId)
      .eq("user_id", userId)
      .order("authority_tier", { ascending: true })
      .order("created_at", { ascending: true }),
    authClient
      .from("research_requirements")
      .select("*")
      .eq("research_job_id", jobId)
      .eq("user_id", userId)
      .order("created_at", { ascending: true }),
  ]);

  if (jobErr || !job) {
    return null;
  }

  return {
    job,
    sources: sources ?? [],
    requirements: requirements ?? [],
  };
}

/**
 * Authenticated, job-based AI application research, verification, and
 * document acquisition Edge Function.
 *
 * Routes:
 *   GET  /research?jobId=<uuid>             -> full job bundle
 *   GET  /research?conversationId=<uuid>    -> latest job for conversation
 *   GET  /research?applicationId=<uuid>     -> latest job for application
 *   GET  /research                          -> list user's research jobs + provider readiness
 *   POST /research/start                    -> create or reuse cached job
 *   POST /research/step                     -> execute next bounded pipeline stage (202 continuation)
 *   POST /research/requirements/status      -> update user tracking status (never verification status)
 *   POST /research/promote                  -> copy user-selected requirements into `application_requirements`
 */
export async function handleResearchRequest(
  req: Request,
  deps: ResearchHandlerDeps = {},
): Promise<Response> {
  const preflight = handleCorsPreflight(req);
  if (preflight) return preflight;

  const authenticate = deps.authenticateFn ?? requireAuthenticatedUser;
  const authResult = await authenticate(req);
  if (!authResult.ok) return authResult.response;
  const auth = authResult.context;

  const serviceClient =
    (deps.serviceClientFactory ?? createServiceRoleClient)();
  const suffix = resolveRouteSuffix(req);

  // ==========================================================================
  // GET /research — read job(s), sources, requirements & provider config state
  // ==========================================================================
  if (req.method === "GET") {
    const url = new URL(req.url);
    const jobId = url.searchParams.get("jobId");
    const conversationId = url.searchParams.get("conversationId");
    const applicationId = url.searchParams.get("applicationId");
    const missingProviders = getMissingProviders(deps);

    // GET /research/replacements?applicationId=<uuid>
    if (suffix === "/replacements") {
      if (!applicationId || !isValidUuid(applicationId)) {
        return errorResponse(
          req,
          "INVALID_ID",
          "Valid applicationId query parameter is required.",
          400,
        );
      }

      const { data: app } = await auth.supabase
        .from("applications")
        .select("id")
        .eq("id", applicationId)
        .eq("user_id", auth.userId)
        .maybeSingle();

      if (!app) {
        return errorResponse(req, "NOT_FOUND", "Application not found.", 404);
      }

      const { data: docRows, error: docErr } = await auth.supabase
        .from("documents")
        .select(
          "id, original_filename, processing_status, uploaded_at, is_active, replaced_by_document_id, replaced_at",
        )
        .eq("application_id", applicationId)
        .eq("user_id", auth.userId)
        .order("uploaded_at", { ascending: true });

      if (docErr) {
        return errorResponse(
          req,
          "MIGRATION_PENDING",
          "Replacement history requires migration 202612310014_document_replacement_history.sql to be applied.",
          503,
        );
      }

      const history = reconstructReplacementChains(
        (docRows ?? []) as ReplacementDocumentRow[],
      );
      return jsonResponse(
        req,
        {
          applicationId,
          ...history,
        },
        200,
      );
    }

    if (jobId) {
      if (!isValidUuid(jobId)) {
        return errorResponse(req, "INVALID_ID", "Invalid jobId.", 400);
      }
      const bundle = await loadJobBundle(auth.supabase, auth.userId, jobId);
      if (!bundle) {
        return errorResponse(req, "NOT_FOUND", "Research job not found.", 404);
      }
      return jsonResponse(req, { ...bundle, missingProviders }, 200);
    }

    if (conversationId || applicationId) {
      const col = conversationId ? "conversation_id" : "application_id";
      const val = (conversationId ?? applicationId)!;
      if (!isValidUuid(val)) {
        return errorResponse(req, "INVALID_ID", `Invalid ${col}.`, 400);
      }
      const { data: jobs, error } = await auth.supabase
        .from("research_jobs")
        .select("id")
        .eq("user_id", auth.userId)
        .eq(col, val)
        .order("created_at", { ascending: false })
        .limit(1);

      if (error) {
        return errorResponse(
          req,
          "DB_ERROR",
          "Unable to load research job.",
          500,
        );
      }
      if (!jobs || jobs.length === 0) {
        return jsonResponse(
          req,
          { job: null, sources: [], requirements: [], missingProviders },
          200,
        );
      }
      const bundle = await loadJobBundle(
        auth.supabase,
        auth.userId,
        jobs[0].id,
      );
      return jsonResponse(req, { ...bundle, missingProviders }, 200);
    }

    const { data: jobs, error } = await auth.supabase
      .from("research_jobs")
      .select(
        "id, application_id, conversation_id, research_version, category_slug, status, progress_summary, application_summary, api_usage, error_code, error_message, created_at, updated_at, completed_at",
      )
      .eq("user_id", auth.userId)
      .order("created_at", { ascending: false })
      .limit(20);

    if (error) {
      return errorResponse(
        req,
        "DB_ERROR",
        "Unable to load research history.",
        500,
      );
    }

    return jsonResponse(
      req,
      { jobs: jobs ?? [], missingProviders },
      200,
    );
  }

  if (req.method !== "POST") {
    return errorResponse(
      req,
      "METHOD_NOT_ALLOWED",
      `Method ${req.method} is not allowed. Use GET or POST.`,
      405,
    );
  }

  // ==========================================================================
  // POST /research/start
  // ==========================================================================
  if (suffix === "/start") {
    const missingProviders = getMissingProviders(deps);
    if (missingProviders.length > 0) {
      return errorResponse(
        req,
        "RESEARCH_PROVIDER_NOT_CONFIGURED",
        "External web research API credentials are not configured on the server yet.",
        503,
        { missingEnvVars: missingProviders },
      );
    }

    const parsed = await parseJsonBody<Record<string, unknown>>(req);
    if (!parsed.ok) return parsed.response;

    const conversationId = typeof parsed.data.conversationId === "string" &&
        isValidUuid(parsed.data.conversationId)
      ? parsed.data.conversationId
      : null;
    const applicationId = typeof parsed.data.applicationId === "string" &&
        isValidUuid(parsed.data.applicationId)
      ? parsed.data.applicationId
      : null;
    const forceRefresh = parsed.data.forceRefresh === true;

    let intake: ApplicationIntakeContext = {};
    if (conversationId) {
      const { data: conv } = await auth.supabase
        .from("application_conversations")
        .select("id, intake_context, application_id")
        .eq("id", conversationId)
        .eq("user_id", auth.userId)
        .maybeSingle();
      if (!conv) {
        return errorResponse(req, "NOT_FOUND", "Conversation not found.", 404);
      }
      intake = (conv.intake_context ?? {}) as ApplicationIntakeContext;
    } else if (
      parsed.data.intakeContext && typeof parsed.data.intakeContext === "object"
    ) {
      intake = parsed.data.intakeContext as ApplicationIntakeContext;
    } else {
      return errorResponse(
        req,
        "VALIDATION_ERROR",
        "Provide conversationId or intakeContext to start research.",
        400,
      );
    }

    if (applicationId) {
      const { data: app } = await auth.supabase
        .from("applications")
        .select("id")
        .eq("id", applicationId)
        .eq("user_id", auth.userId)
        .maybeSingle();
      if (!app) {
        return errorResponse(req, "NOT_FOUND", "Application not found.", 404);
      }
    }

    if (!intake.applicationName || intake.applicationName.trim().length < 2) {
      return errorResponse(
        req,
        "INCOMPLETE_INTAKE",
        "Tell us what application you are applying for before starting research.",
        400,
      );
    }

    const dayBucket = new Date().toISOString().slice(0, 10);
    const keySource = JSON.stringify({
      category: intake.categorySlug ?? "other-application",
      name: intake.applicationName.trim().toLowerCase(),
      org: (intake.organization ?? "").trim().toLowerCase(),
      country: (intake.country ?? "").trim().toLowerCase(),
      state: (intake.stateOrRegion ?? "").trim().toLowerCase(),
      cycle: (intake.academicYearOrCycle ?? "").trim().toLowerCase(),
      bucket: forceRefresh ? new Date().toISOString() : dayBucket,
    });
    const idempotencyKey = `res_${await normalizeIdempotencyHash(keySource)}`;

    // Reuse valid cached job when not forcing refresh.
    if (!forceRefresh) {
      const { data: existing } = await auth.supabase
        .from("research_jobs")
        .select("id, status, completed_at")
        .eq("user_id", auth.userId)
        .eq("idempotency_key", idempotencyKey)
        .maybeSingle();

      if (existing) {
        const bundle = await loadJobBundle(
          auth.supabase,
          auth.userId,
          existing.id,
        );
        if (bundle) {
          return jsonResponse(
            req,
            { ...bundle, reusedCache: true, nextStep: existing.status },
            200,
          );
        }
      }
    }

    const expiresAt = new Date(Date.now() + CACHE_TTL_HOURS * 3_600_000)
      .toISOString();
    const { data: created, error: createErr } = await serviceClient
      .from("research_jobs")
      .insert({
        user_id: auth.userId,
        application_id: applicationId,
        conversation_id: conversationId,
        idempotency_key: idempotencyKey,
        category_slug: intake.categorySlug ?? "other-application",
        intake_snapshot: intake,
        status: "queued",
        progress_summary: "Queued — ready to search official sources.",
        started_at: new Date().toISOString(),
        expires_at: expiresAt,
      })
      .select("*")
      .single();

    if (createErr || !created) {
      return errorResponse(
        req,
        "DB_ERROR",
        "Unable to create research job.",
        500,
      );
    }

    if (conversationId) {
      await serviceClient
        .from("application_conversations")
        .update({ status: "researching" })
        .eq("id", conversationId)
        .eq("user_id", auth.userId);
    }

    return jsonResponse(
      req,
      {
        job: created,
        sources: [],
        requirements: [],
        nextStep: "searching",
        reusedCache: false,
      },
      202,
    );
  }

  // ==========================================================================
  // POST /research/step — bounded, resumable execution stage
  // ==========================================================================
  if (suffix === "/step") {
    const parsed = await parseJsonBody<Record<string, unknown>>(req);
    if (!parsed.ok) return parsed.response;

    const jobId = parsed.data.jobId;
    if (!isValidUuid(jobId)) {
      return errorResponse(
        req,
        "INVALID_ID",
        "jobId must be a valid UUID.",
        400,
      );
    }

    const { data: job, error: jobErr } = await auth.supabase
      .from("research_jobs")
      .select("*")
      .eq("id", jobId)
      .eq("user_id", auth.userId)
      .maybeSingle();

    if (jobErr || !job) {
      return errorResponse(req, "NOT_FOUND", "Research job not found.", 404);
    }

    if (
      job.status === "completed" ||
      job.status === "partially_completed" ||
      job.status === "failed" ||
      job.status === "cancelled"
    ) {
      const bundle = await loadJobBundle(auth.supabase, auth.userId, job.id);
      return jsonResponse(req, { ...bundle, completed: true }, 200);
    }

    const usage = (job.api_usage ?? {
      serpCalls: 0,
      scraperCalls: 0,
      geminiCalls: 0,
      cacheHits: 0,
      failures: 0,
    }) as Record<string, number>;
    const intake = (job.intake_snapshot ?? {}) as ApplicationIntakeContext;

    // Stage 1: SEARCHING via SerpApi
    if (job.status === "queued" || job.status === "searching") {
      if (!isSerpApiConfigured(deps.serp?.apiKey)) {
        await serviceClient
          .from("research_jobs")
          .update({
            status: "failed",
            error_code: "RESEARCH_PROVIDER_NOT_CONFIGURED",
            error_message: "SERPAPI_API_KEY is not configured.",
            progress_summary: "Stopped — search provider key is missing.",
          })
          .eq("id", job.id)
          .eq("user_id", auth.userId);
        return errorResponse(
          req,
          "RESEARCH_PROVIDER_NOT_CONFIGURED",
          "SERPAPI_API_KEY is not configured.",
          503,
          { missingEnvVars: ["SERPAPI_API_KEY"] },
        );
      }

      const queries = buildResearchQueries(intake);
      const discovered = [];
      let serpErrors = 0;

      for (const q of queries) {
        const res = await searchWithSerpApi(
          q,
          { preferredOfficialUrl: intake.officialUrl, numResults: 6 },
          deps.serp,
        );
        usage.serpCalls = (usage.serpCalls ?? 0) + 1;
        if (res.ok) {
          discovered.push(...res.sources);
        } else {
          serpErrors += 1;
          usage.failures = (usage.failures ?? 0) + 1;
        }
      }

      const ranked = rankAndDeduplicateSources(discovered, MAX_SOURCES_TO_KEEP);

      if (ranked.length === 0) {
        const failed = await serviceClient
          .from("research_jobs")
          .update({
            status: "failed",
            queries_executed: queries,
            api_usage: usage,
            error_code: serpErrors > 0 ? "SEARCH_FAILED" : "NO_SOURCES_FOUND",
            error_message:
              "No official or relevant sources could be discovered. Try refining the application name, location, or adding an official link.",
            progress_summary: "No sources found during search.",
          })
          .eq("id", job.id)
          .eq("user_id", auth.userId);
        void failed;
        const bundle = await loadJobBundle(auth.supabase, auth.userId, job.id);
        return jsonResponse(req, { ...bundle, completed: true }, 200);
      }

      await serviceClient.from("research_sources").upsert(
        ranked.map((s) => ({
          research_job_id: job.id,
          user_id: auth.userId,
          url: s.url,
          canonical_url: s.canonicalUrl,
          domain: s.domain,
          title: s.title,
          snippet: s.snippet,
          source_kind: s.sourceKind,
          authority_tier: s.authorityTier,
          search_query: s.searchQuery,
          scrape_status: "pending",
        })),
        { onConflict: "research_job_id,canonical_url" },
      );

      await serviceClient
        .from("research_jobs")
        .update({
          status: "extracting",
          queries_executed: queries,
          api_usage: usage,
          progress_summary:
            `Found ${ranked.length} sources. Preparing to extract official pages...`,
        })
        .eq("id", job.id)
        .eq("user_id", auth.userId);

      const bundle = await loadJobBundle(auth.supabase, auth.userId, job.id);
      return jsonResponse(
        req,
        { ...bundle, completed: false, nextStep: "extracting" },
        202,
      );
    }

    // Stage 2: EXTRACTING via ScraperAPI (bounded batch per step)
    if (job.status === "extracting") {
      const { data: pendingSources } = await auth.supabase
        .from("research_sources")
        .select("*")
        .eq("research_job_id", job.id)
        .eq("user_id", auth.userId)
        .eq("scrape_status", "pending")
        .order("authority_tier", { ascending: true })
        .limit(MAX_SCRAPE_PER_STEP);

      if (pendingSources && pendingSources.length > 0) {
        const cutoff = new Date(Date.now() - CACHE_TTL_HOURS * 3_600_000)
          .toISOString();

        for (const src of pendingSources) {
          // Reuse recently scraped copy for identical canonical URL (cost control).
          const { data: cached } = await auth.supabase
            .from("research_sources")
            .select(
              "title, extracted_headings, extracted_excerpt, extracted_links, last_updated_text, content_hash, http_status, scraped_at",
            )
            .eq("user_id", auth.userId)
            .eq("canonical_url", src.canonical_url)
            .eq("scrape_status", "scraped")
            .gte("scraped_at", cutoff)
            .neq("research_job_id", job.id)
            .limit(1)
            .maybeSingle();

          if (cached && cached.extracted_excerpt) {
            usage.cacheHits = (usage.cacheHits ?? 0) + 1;
            await serviceClient
              .from("research_sources")
              .update({
                scrape_status: "scraped",
                title: cached.title || src.title,
                extracted_headings: cached.extracted_headings,
                extracted_excerpt: cached.extracted_excerpt,
                extracted_links: cached.extracted_links,
                last_updated_text: cached.last_updated_text,
                content_hash: cached.content_hash,
                http_status: cached.http_status,
                scraped_at: cached.scraped_at,
              })
              .eq("id", src.id)
              .eq("user_id", auth.userId);
            continue;
          }

          const scraped = await scrapePageWithScraperApi(
            src.url,
            { renderJs: src.authority_tier <= 3 },
            deps.scraper,
          );
          usage.scraperCalls = (usage.scraperCalls ?? 0) + 1;

          if (!scraped.ok) {
            usage.failures = (usage.failures ?? 0) + 1;
          }

          await serviceClient
            .from("research_sources")
            .update({
              scrape_status: scraped.status,
              http_status: scraped.httpStatus ?? null,
              title: scraped.title || src.title,
              extracted_headings: scraped.headings,
              extracted_excerpt: scraped.excerpt,
              extracted_links: scraped.links,
              last_updated_text: scraped.lastUpdatedText,
              content_hash: scraped.contentHash,
              error_reason: scraped.errorReason ?? null,
              scraped_at: scraped.ok ? new Date().toISOString() : null,
            })
            .eq("id", src.id)
            .eq("user_id", auth.userId);
        }
      }

      const { data: allSources } = await auth.supabase
        .from("research_sources")
        .select("scrape_status")
        .eq("research_job_id", job.id)
        .eq("user_id", auth.userId);

      const remaining = (allSources ?? []).filter((s) =>
        s.scrape_status === "pending"
      ).length;
      const scrapedCount = (allSources ?? []).filter((s) =>
        s.scrape_status === "scraped"
      ).length;
      const failedCount = (allSources ?? []).filter((s) =>
        s.scrape_status !== "pending" && s.scrape_status !== "scraped"
      ).length;

      if (remaining > 0) {
        await serviceClient
          .from("research_jobs")
          .update({
            status: "extracting",
            api_usage: usage,
            progress_summary:
              `Extracted ${scrapedCount} page(s); ${remaining} remaining...`,
          })
          .eq("id", job.id)
          .eq("user_id", auth.userId);

        const bundle = await loadJobBundle(auth.supabase, auth.userId, job.id);
        return jsonResponse(
          req,
          { ...bundle, completed: false, nextStep: "extracting" },
          202,
        );
      }

      const nextStatus = mapJobStatusAfterScrape(scrapedCount, failedCount);
      await serviceClient
        .from("research_jobs")
        .update({
          status: nextStatus,
          api_usage: usage,
          completed_at: nextStatus === "partially_completed"
            ? new Date().toISOString()
            : null,
          progress_summary: nextStatus === "partially_completed"
            ? "Websites blocked or failed extraction; no unverified requirements were fabricated."
            : `Extracted ${scrapedCount} source page(s). Ready to verify requirements...`,
        })
        .eq("id", job.id)
        .eq("user_id", auth.userId);

      const bundle = await loadJobBundle(auth.supabase, auth.userId, job.id);
      return jsonResponse(
        req,
        {
          ...bundle,
          completed: nextStatus === "partially_completed",
          nextStep: nextStatus === "analyzing" ? "analyzing" : null,
        },
        nextStatus === "analyzing" ? 202 : 200,
      );
    }

    // Stage 3: ANALYZING + VERIFYING + GENERATING_DOCUMENT_GUIDES via Gemini
    const rateLimitFn = deps.rateLimitFn ?? enforceGeminiRateLimit;
    const blocked = await rateLimitFn(
      req,
      serviceClient,
      auth.userId,
      "gemini_extract",
    );
    if (blocked) {
      return blocked;
    }

    await serviceClient
      .from("research_jobs")
      .update({
        status: "verifying",
        progress_summary:
          "Cross-checking claims, official citations, and document guides...",
      })
      .eq("id", job.id)
      .eq("user_id", auth.userId);

    const { data: sourceRows } = await auth.supabase
      .from("research_sources")
      .select("*")
      .eq("research_job_id", job.id)
      .eq("user_id", auth.userId)
      .order("authority_tier", { ascending: true });

    const forVerification: ScrapedSourceForVerification[] = (sourceRows ?? [])
      .map((s) => ({
        id: s.id,
        url: s.url,
        canonicalUrl: s.canonical_url,
        domain: s.domain,
        title: s.title,
        sourceKind: s.source_kind,
        authorityTier: s.authority_tier,
        scrapeStatus: s.scrape_status,
        extractedExcerpt: s.extracted_excerpt,
        extractedHeadings: Array.isArray(s.extracted_headings)
          ? s.extracted_headings
          : [],
        extractedLinks: Array.isArray(s.extracted_links)
          ? s.extracted_links
          : [],
        lastUpdatedText: s.last_updated_text,
      }));

    let analysis;
    try {
      analysis = await analyzeAndVerifySources(
        intake,
        forVerification,
        deps.gemini,
      );
      usage.geminiCalls = (usage.geminiCalls ?? 0) + 1;
    } catch {
      usage.failures = (usage.failures ?? 0) + 1;
      await serviceClient
        .from("research_jobs")
        .update({
          status: "failed",
          api_usage: usage,
          error_code: "VERIFICATION_FAILED",
          error_message:
            "AI requirement verification failed temporarily. You can retry this step.",
          progress_summary: "Verification failed — retry to complete analysis.",
        })
        .eq("id", job.id)
        .eq("user_id", auth.userId);

      const bundle = await loadJobBundle(auth.supabase, auth.userId, job.id);
      return jsonResponse(req, { ...bundle, completed: true }, 200);
    }

    if (analysis.requirements.length > 0) {
      await serviceClient.from("research_requirements").upsert(
        analysis.requirements.map((r) => ({
          research_job_id: job.id,
          user_id: auth.userId,
          code: r.code,
          claim_title: r.claimTitle,
          document_name: r.documentName,
          description: r.description,
          why_required: r.whyRequired,
          requirement_scope: r.requirementScope,
          condition_explanation: r.conditionExplanation,
          required_document_type: r.requiredDocumentType,
          accepted_formats: r.acceptedFormats,
          validity_guidance: r.validityGuidance,
          issuing_authority: r.issuingAuthority,
          verification_status: r.verificationStatus,
          verification_reason: r.verificationReason,
          conflict_notes: r.conflictNotes,
          official_source_url: r.officialSourceUrl,
          supporting_evidence: r.supportingEvidence,
          cross_check_count: r.crossCheckCount,
          acquisition_guide: r.acquisitionGuide,
          user_tracking_status: "missing",
        })),
        { onConflict: "research_job_id,code" },
      );
    }

    const hadScrapeFailures = (sourceRows ?? []).some((s) =>
      s.scrape_status !== "scraped"
    );
    const finalStatus: ResearchJobStatus = hadScrapeFailures
      ? "partially_completed"
      : "completed";

    await serviceClient
      .from("research_jobs")
      .update({
        status: finalStatus,
        api_usage: usage,
        application_summary: analysis.summary,
        completed_at: new Date().toISOString(),
        progress_summary:
          `Identified ${analysis.requirements.length} requirement(s): ${analysis.summary.verifiedCount} verified, ${analysis.summary.conflictingCount} conflicting, ${analysis.summary.unverifiedCount} unverified/review.`,
      })
      .eq("id", job.id)
      .eq("user_id", auth.userId);

    if (job.conversation_id) {
      await serviceClient
        .from("application_conversations")
        .update({ status: "completed" })
        .eq("id", job.conversation_id)
        .eq("user_id", auth.userId);
    }

    const bundle = await loadJobBundle(auth.supabase, auth.userId, job.id);
    return jsonResponse(req, { ...bundle, completed: true }, 200);
  }

  // ==========================================================================
  // POST /research/requirements/status — user progress tracking ONLY
  // ==========================================================================
  if (suffix === "/requirements/status") {
    const parsed = await parseJsonBody<Record<string, unknown>>(req);
    if (!parsed.ok) return parsed.response;

    const requirementId = parsed.data.requirementId;
    const status = parsed.data.userTrackingStatus;

    if (!isValidUuid(requirementId)) {
      return errorResponse(req, "INVALID_ID", "Invalid requirementId.", 400);
    }
    if (
      typeof status !== "string" ||
      !VALID_TRACKING_STATUSES.has(status as UserTrackingStatus)
    ) {
      return errorResponse(
        req,
        "VALIDATION_ERROR",
        "Invalid userTrackingStatus value.",
        400,
      );
    }

    // Verify ownership through caller's RLS client before service write.
    const { data: owned } = await auth.supabase
      .from("research_requirements")
      .select("id")
      .eq("id", requirementId)
      .eq("user_id", auth.userId)
      .maybeSingle();

    if (!owned) {
      return errorResponse(req, "NOT_FOUND", "Requirement not found.", 404);
    }

    // Strictly update ONLY user_tracking_status — never touch verification_status.
    const { data: updated, error } = await serviceClient
      .from("research_requirements")
      .update({ user_tracking_status: status })
      .eq("id", requirementId)
      .eq("user_id", auth.userId)
      .select("*")
      .single();

    if (error || !updated) {
      return errorResponse(
        req,
        "DB_ERROR",
        "Unable to update tracking status.",
        500,
      );
    }

    return jsonResponse(req, { requirement: updated }, 200);
  }

  // ==========================================================================
  // POST /research/promote — copy researched requirements into workspace checklist
  // ==========================================================================
  if (suffix === "/promote") {
    const parsed = await parseJsonBody<Record<string, unknown>>(req);
    if (!parsed.ok) return parsed.response;

    const jobId = parsed.data.jobId;
    const applicationId = parsed.data.applicationId;
    const rawReqIds = Array.isArray(parsed.data.requirementIds)
      ? parsed.data.requirementIds.filter((id): id is string => isValidUuid(id))
      : null;

    if (!isValidUuid(jobId) || !isValidUuid(applicationId)) {
      return errorResponse(
        req,
        "INVALID_ID",
        "Valid jobId and applicationId are required.",
        400,
      );
    }

    const [{ data: job }, { data: app }] = await Promise.all([
      auth.supabase
        .from("research_jobs")
        .select("id, application_id")
        .eq("id", jobId)
        .eq("user_id", auth.userId)
        .maybeSingle(),
      auth.supabase
        .from("applications")
        .select("id")
        .eq("id", applicationId)
        .eq("user_id", auth.userId)
        .maybeSingle(),
    ]);

    if (!job || !app) {
      return errorResponse(
        req,
        "NOT_FOUND",
        "Research job or application not found.",
        404,
      );
    }

    // Strict cross-application boundary: a research job already bound to one
    // application can NEVER be promoted into a different application.
    const existingBoundAppId =
      typeof (job as { application_id?: unknown }).application_id === "string"
        ? (job as { application_id: string }).application_id
        : null;

    if (existingBoundAppId && existingBoundAppId !== applicationId) {
      return errorResponse(
        req,
        "CROSS_APPLICATION_CONFLICT",
        "This research job is already linked to a different application and cannot be promoted here.",
        409,
      );
    }

    // Atomically & idempotently bind standalone research jobs to their first
    // explicitly selected destination application.
    if (!existingBoundAppId) {
      const { data: boundJob, error: bindErr } = await serviceClient
        .from("research_jobs")
        .update({ application_id: applicationId })
        .eq("id", jobId)
        .eq("user_id", auth.userId)
        .is("application_id", null)
        .select("id, application_id")
        .maybeSingle();

      if (bindErr) {
        return errorResponse(
          req,
          "DB_ERROR",
          "Unable to link research job to destination application.",
          500,
        );
      }

      if (!boundJob) {
        // Concurrent request bound the job first — verify it chose the same app.
        const { data: rechecked } = await auth.supabase
          .from("research_jobs")
          .select("application_id")
          .eq("id", jobId)
          .eq("user_id", auth.userId)
          .maybeSingle();

        const recheckedAppId =
          typeof (rechecked as { application_id?: unknown } | null)
              ?.application_id === "string"
            ? (rechecked as { application_id: string }).application_id
            : null;
        if (recheckedAppId && recheckedAppId !== applicationId) {
          return errorResponse(
            req,
            "CROSS_APPLICATION_CONFLICT",
            "This research job was concurrently linked to a different application.",
            409,
          );
        }
      }
    }

    let reqQuery = auth.supabase
      .from("research_requirements")
      .select("*")
      .eq("research_job_id", jobId)
      .eq("user_id", auth.userId)
      .neq("requirement_scope", "not_applicable");

    if (rawReqIds && rawReqIds.length > 0) {
      reqQuery = reqQuery.in("id", rawReqIds);
    }

    const { data: reqs } = await reqQuery;

    if (!reqs || reqs.length === 0) {
      return jsonResponse(req, { promotedCount: 0, links: [] }, 200);
    }

    // Insert strictly as `proposed` / `ai_proposed` so users explicitly confirm
    // rules before they drive deterministic readiness scoring.
    const rows = reqs.map((r) => ({
      application_id: applicationId,
      user_id: auth.userId,
      code: r.code,
      title: (r.document_name || r.claim_title).slice(0, 200),
      description: r.description || r.why_required,
      required_document_type: r.required_document_type,
      is_mandatory: r.requirement_scope === "required_for_all",
      accepted_formats: r.accepted_formats,
      validity_guidance: r.validity_guidance,
      official_source_url: r.official_source_url?.startsWith("https://")
        ? r.official_source_url
        : null,
      obtain_instructions: [
        r.issuing_authority ? `Issued by: ${r.issuing_authority}.` : "",
        r.acquisition_guide?.onlineProcedure?.portalUrl
          ? `Online portal: ${r.acquisition_guide.onlineProcedure.portalUrl}`
          : "",
        r.acquisition_guide?.offlineProcedure?.officeToVisit
          ? `Offline office: ${r.acquisition_guide.offlineProcedure.officeToVisit}`
          : "",
      ]
        .filter(Boolean)
        .join(" ")
        .slice(0, 1000),
      provenance_status: "ai_proposed",
      status: "proposed",
      confirmed_at: null,
      validation_rules: {
        researchMetadata: {
          researchJobId: jobId,
          researchRequirementId: r.id,
          requirementScope: r.requirement_scope,
          conditionExplanation: r.condition_explanation ?? null,
          issuingAuthority: r.issuing_authority ?? null,
          verificationStatus: r.verification_status,
          verificationReason: r.verification_reason,
          supportingEvidence: Array.isArray(r.supporting_evidence)
            ? r.supporting_evidence.slice(0, 6)
            : [],
          acquisitionGuide: r.acquisition_guide ?? {},
        },
      },
      source_reference: r.official_source_url || r.verification_reason,
    }));

    // Check which requirement codes already exist so we never overwrite manual
    // user edits and can report accurate newlyImported vs skippedExisting counts.
    const codes = reqs.map((r) => r.code);
    const { data: preExistingReqs } = await auth.supabase
      .from("application_requirements")
      .select("id, code")
      .eq("application_id", applicationId)
      .eq("user_id", auth.userId)
      .in("code", codes);
    const preExistingCodes = new Set(
      (preExistingReqs ?? []).map((r) => r.code),
    );
    const rowsToInsert = rows.filter((r) => !preExistingCodes.has(r.code));
    const skippedExistingCount = rows.length - rowsToInsert.length;

    if (rowsToInsert.length > 0) {
      const { error: upsertErr } = await serviceClient
        .from("application_requirements")
        .upsert(rowsToInsert, {
          onConflict: "application_id,code",
          ignoreDuplicates: true,
        });

      if (upsertErr) {
        return errorResponse(
          req,
          "DB_ERROR",
          "Unable to save requirements into application workspace.",
          500,
          { retryable: true },
        );
      }
    }

    // Link research_requirements back to their corresponding application_requirements rows.
    const { data: appReqs } = await auth.supabase
      .from("application_requirements")
      .select("id, code")
      .eq("application_id", applicationId)
      .eq("user_id", auth.userId)
      .in("code", codes);

    const idByCode = new Map<string, string>();
    for (const ar of appReqs ?? []) {
      idByCode.set(ar.code, ar.id);
    }

    const links: Array<{
      researchRequirementId: string;
      applicationRequirementId: string;
      code: string;
    }> = [];
    let failedLinkCount = 0;

    for (const r of reqs) {
      const appReqId = idByCode.get(r.code);
      if (!appReqId) continue;
      const { error: linkErr } = await serviceClient
        .from("research_requirements")
        .update({ linked_application_requirement_id: appReqId })
        .eq("id", r.id)
        .eq("user_id", auth.userId);
      if (linkErr) {
        failedLinkCount += 1;
        continue;
      }
      links.push({
        researchRequirementId: r.id,
        applicationRequirementId: appReqId,
        code: r.code,
      });
    }

    if (failedLinkCount > 0) {
      return errorResponse(
        req,
        "PARTIAL_IMPORT_FAILED",
        `Imported requirements, but ${failedLinkCount} link(s) could not be saved. Retry safely to complete linking.`,
        500,
        {
          retryable: true,
          boundApplicationId: applicationId,
          newlyImportedCount: rowsToInsert.length,
          skippedExistingCount,
          failedLinkCount,
        },
      );
    }

    return jsonResponse(
      req,
      {
        promotedCount: links.length,
        newlyImportedCount: rowsToInsert.length,
        skippedExistingCount,
        boundApplicationId: applicationId,
        links,
      },
      200,
    );
  }

  // ==========================================================================
  // POST /research/match — intelligent document-to-requirement matching
  // ==========================================================================
  if (suffix === "/match") {
    const parsed = await parseJsonBody<Record<string, unknown>>(req);
    if (!parsed.ok) return parsed.response;

    const applicationId = parsed.data.applicationId;
    if (!isValidUuid(applicationId)) {
      return errorResponse(
        req,
        "INVALID_ID",
        "Valid applicationId required.",
        400,
      );
    }

    const { data: app } = await auth.supabase
      .from("applications")
      .select("id")
      .eq("id", applicationId)
      .eq("user_id", auth.userId)
      .maybeSingle();

    if (!app) {
      return errorResponse(req, "NOT_FOUND", "Application not found.", 404);
    }

    // Load active owned documents strictly scoped to the requested application.
    // Gracefully fall back if migration 0014 (`is_active`) is not yet applied.
    let docsData: unknown[] | null = null;
    const docsWithActiveRes = await auth.supabase
      .from("documents")
      .select(
        "id, application_id, document_type, mime_type, processing_status, uploaded_at, is_active",
      )
      .eq("application_id", applicationId)
      .eq("user_id", auth.userId)
      .neq("processing_status", "deleting");

    if (
      docsWithActiveRes.error &&
      (docsWithActiveRes.error.code === "42703" ||
        /is_active.*does not exist/i.test(
          docsWithActiveRes.error.message ?? "",
        ))
    ) {
      const baseDocsRes = await auth.supabase
        .from("documents")
        .select(
          "id, application_id, document_type, mime_type, processing_status, uploaded_at",
        )
        .eq("application_id", applicationId)
        .eq("user_id", auth.userId)
        .neq("processing_status", "deleting");
      docsData = baseDocsRes.data;
    } else {
      docsData = docsWithActiveRes.data;
    }

    const docs = ((docsData ?? []) as Array<{
      id: string;
      application_id?: string;
      document_type: string;
      mime_type: string;
      processing_status: string;
      uploaded_at: string;
      is_active?: boolean | null;
    }>).filter(
      (d) =>
        (!d.application_id || d.application_id === applicationId) &&
        d.is_active !== false,
    );

    const { data: reqs } = await auth.supabase
      .from("application_requirements")
      .select(
        "id, code, title, description, required_document_type, is_mandatory, status, accepted_formats, validation_rules",
      )
      .eq("application_id", applicationId)
      .eq("user_id", auth.userId)
      .neq("status", "rejected");

    const docIds = docs.map((d) => d.id);
    const { data: extractions } = docIds.length > 0
      ? await auth.supabase
        .from("extraction_results")
        .select("document_id, extraction_status, extracted_data, created_at")
        .in("document_id", docIds)
        .order("created_at", { ascending: false })
      : { data: [] };

    const latestByDoc = new Map<
      string,
      {
        extraction_status: string;
        extracted_data: Record<string, unknown>;
      }
    >();
    for (const ex of extractions ?? []) {
      if (!latestByDoc.has(ex.document_id)) {
        latestByDoc.set(ex.document_id, {
          extraction_status: ex.extraction_status,
          extracted_data: (ex.extracted_data ?? {}) as Record<string, unknown>,
        });
      }
    }

    const matchDocs: MatchableDocument[] = docs
      .filter((d) => d.is_active !== false)
      .map((d) => {
        const latest = latestByDoc.get(d.id);
        const data = latest?.extracted_data ?? {};
        const fields = (data.fields ?? data.extractedFields ?? data) as Record<
          string,
          unknown
        >;
        const rawQuality = data.qualityStatus;
        const qualityStatus =
          rawQuality === "low_quality" || rawQuality === "unreadable"
            ? rawQuality
            : "ok";
        const confidence = typeof data.confidence === "number"
          ? data.confidence
          : null;

        return {
          id: d.id,
          documentType: d.document_type,
          documentSubtype: typeof fields.documentSubtype === "string"
            ? fields.documentSubtype
            : null,
          classificationConfidence: confidence,
          needsUserConfirmation: data.needsUserConfirmation === true,
          mimeType: d.mime_type,
          processingStatus: d.processing_status,
          extractionStatus: latest?.extraction_status === "succeeded" ||
              latest?.extraction_status === "failed" ||
              latest?.extraction_status === "processing" ||
              latest?.extraction_status === "pending"
            ? latest.extraction_status
            : "none",
          qualityStatus,
          qualityIssues: Array.isArray(data.qualityIssues)
            ? data.qualityIssues.filter((x): x is string =>
              typeof x === "string"
            )
            : [],
          extractedFields: fields,
        };
      });

    const matchReqs: MatchableRequirement[] = (reqs ?? []).map((r) => {
      const vr = (r.validation_rules ?? {}) as Record<string, unknown>;
      const meta = (vr.researchMetadata ?? {}) as Record<string, unknown>;
      const scope = meta.requirementScope;
      return {
        id: r.id,
        code: r.code,
        title: r.title,
        description: r.description,
        requiredDocumentType: r.required_document_type,
        isMandatory: r.is_mandatory !== false,
        requirementScope: scope === "required_for_all" ||
            scope === "conditional" ||
            scope === "optional" ||
            scope === "not_applicable"
          ? scope
          : (r.is_mandatory !== false ? "required_for_all" : "optional"),
        status: r.status,
        issuingAuthority: typeof meta.issuingAuthority === "string"
          ? meta.issuingAuthority
          : null,
        acceptedFormats: Array.isArray(r.accepted_formats)
          ? r.accepted_formats
          : undefined,
      };
    });

    const evaluated = matchDocumentsToRequirements({
      documents: matchDocs,
      requirements: matchReqs,
      todayIso: new Date().toISOString().slice(0, 10),
    });

    // Best-effort persistence (tolerates migration 0013 not yet applied remotely).
    let persisted = false;
    if (evaluated.matches.length > 0) {
      const { error: persistErr } = await serviceClient
        .from("requirement_document_matches")
        .upsert(
          evaluated.matches.map((m) => ({
            user_id: auth.userId,
            application_id: applicationId,
            document_id: m.documentId,
            application_requirement_id: m.requirementId,
            match_status: m.matchStatus,
            match_confidence: m.confidence,
            match_reason: m.reason,
            matched_signals: m.matchedSignals,
            discrepancies: m.discrepancies,
            lifecycle_stage: m.lifecycleStage,
            checked_at: new Date().toISOString(),
          })),
          { onConflict: "document_id,application_requirement_id" },
        );
      persisted = !persistErr;
    }

    return jsonResponse(
      req,
      {
        matches: evaluated.matches,
        readiness: evaluated.readiness,
        persisted,
      },
      200,
    );
  }

  // ==========================================================================
  // POST /research/matches/confirm — user confirm / reject / revert match
  // ==========================================================================
  if (suffix === "/matches/confirm") {
    const parsed = await parseJsonBody<Record<string, unknown>>(req);
    if (!parsed.ok) return parsed.response;

    const documentId = parsed.data.documentId;
    const applicationRequirementId = parsed.data.applicationRequirementId;
    const decision = parsed.data.decision;

    if (!isValidUuid(documentId) || !isValidUuid(applicationRequirementId)) {
      return errorResponse(
        req,
        "INVALID_ID",
        "Valid documentId and applicationRequirementId are required.",
        400,
      );
    }

    if (
      decision !== "confirm" &&
      decision !== "reject" &&
      decision !== "reset"
    ) {
      return errorResponse(
        req,
        "VALIDATION_ERROR",
        "decision must be 'confirm', 'reject', or 'reset'.",
        400,
      );
    }

    // Strict ownership verification via caller's RLS client.
    const [{ data: doc }, { data: appReq }] = await Promise.all([
      auth.supabase
        .from("documents")
        .select("id, application_id")
        .eq("id", documentId)
        .eq("user_id", auth.userId)
        .maybeSingle(),
      auth.supabase
        .from("application_requirements")
        .select("id, application_id, title")
        .eq("id", applicationRequirementId)
        .eq("user_id", auth.userId)
        .maybeSingle(),
    ]);

    if (!doc || !appReq) {
      return errorResponse(
        req,
        "NOT_FOUND",
        "Document or requirement not found for this application.",
        404,
      );
    }

    if (doc.application_id !== appReq.application_id) {
      return errorResponse(
        req,
        "CROSS_APPLICATION_CONFLICT",
        "A document from one application cannot be associated with a requirement from another application.",
        409,
      );
    }

    const now = new Date().toISOString();
    // User confirmation NEVER claims automated verification or government authenticity!
    const updatePayload: Record<string, unknown> = decision === "confirm"
      ? {
        user_id: auth.userId,
        application_id: doc.application_id,
        document_id: documentId,
        application_requirement_id: applicationRequirementId,
        match_status: "MATCHED",
        is_user_confirmed: true,
        confirmed_at: now,
        lifecycle_stage: "checked",
        match_reason:
          `User confirmed this document matches "${appReq.title}" (user confirmation does not constitute official legal authentication).`,
        matched_signals: [
          "Explicit user confirmation recorded (separate from automated/official verification).",
        ],
        discrepancies: [],
        checked_at: now,
      }
      : decision === "reject"
      ? {
        user_id: auth.userId,
        application_id: doc.application_id,
        document_id: documentId,
        application_requirement_id: applicationRequirementId,
        match_status: "NOT_MATCHED",
        is_user_confirmed: false,
        confirmed_at: null,
        lifecycle_stage: "checked",
        match_reason: `User rejected suggested match for "${appReq.title}".`,
        discrepancies: ["User marked this document as not matching."],
        checked_at: now,
      }
      : {
        user_id: auth.userId,
        application_id: doc.application_id,
        document_id: documentId,
        application_requirement_id: applicationRequirementId,
        match_status: "NEEDS_USER_CONFIRMATION",
        is_user_confirmed: false,
        confirmed_at: null,
        lifecycle_stage: "matched",
        match_reason:
          `Confirmation reverted — review whether this document satisfies "${appReq.title}".`,
        checked_at: now,
      };

    const { data: saved, error: saveErr } = await serviceClient
      .from("requirement_document_matches")
      .upsert(updatePayload, {
        onConflict: "document_id,application_requirement_id",
      })
      .select("*")
      .single();

    if (saveErr || !saved) {
      return errorResponse(
        req,
        "MIGRATION_PENDING",
        "Match confirmation persistence requires migration 202612310013_requirement_document_matches.sql to be applied.",
        503,
      );
    }

    return jsonResponse(
      req,
      {
        match: saved,
        decision,
        authenticityNotice:
          "User confirmation updates your checklist only and does not prove government authenticity or official acceptance.",
      },
      200,
    );
  }

  // ==========================================================================
  // POST /research/replace — non-destructive document replacement history
  // ==========================================================================
  if (suffix === "/replace") {
    const parsed = await parseJsonBody<Record<string, unknown>>(req);
    if (!parsed.ok) return parsed.response;

    const oldDocumentId = parsed.data.oldDocumentId;
    const newDocumentId = parsed.data.newDocumentId;
    const applicationId = parsed.data.applicationId;

    if (
      !isValidUuid(oldDocumentId) ||
      !isValidUuid(newDocumentId) ||
      !isValidUuid(applicationId)
    ) {
      return errorResponse(
        req,
        "INVALID_ID",
        "Valid applicationId, oldDocumentId, and newDocumentId are required.",
        400,
      );
    }

    if (oldDocumentId === newDocumentId) {
      return errorResponse(
        req,
        "VALIDATION_ERROR",
        "Replacement document must be different from the previous document.",
        400,
      );
    }

    // Ownership + same-application check via caller's RLS client.
    const [{ data: oldDoc }, { data: newDoc }] = await Promise.all([
      auth.supabase
        .from("documents")
        .select("id, application_id")
        .eq("id", oldDocumentId)
        .eq("user_id", auth.userId)
        .maybeSingle(),
      auth.supabase
        .from("documents")
        .select("id, application_id, processing_status")
        .eq("id", newDocumentId)
        .eq("user_id", auth.userId)
        .maybeSingle(),
    ]);

    if (
      !oldDoc ||
      !newDoc ||
      oldDoc.application_id !== applicationId ||
      newDoc.application_id !== applicationId
    ) {
      return errorResponse(
        req,
        "NOT_FOUND",
        "Both documents must exist and belong to this application.",
        404,
      );
    }

    // Atomic fenced non-destructive replacement RPC (handles race conditions,
    // idempotent retries, self-reference, and circular-chain prevention).
    const { data: rpcRows, error: rpcErr } = await serviceClient.rpc(
      "replace_document_non_destructive_fenced",
      {
        p_application_id: applicationId,
        p_user_id: auth.userId,
        p_old_document_id: oldDocumentId,
        p_new_document_id: newDocumentId,
      },
    );

    if (rpcErr) {
      return errorResponse(
        req,
        "MIGRATION_PENDING",
        "Replacement history requires migration 202612310014_document_replacement_history.sql to be applied.",
        503,
      );
    }

    const row = Array.isArray(rpcRows) ? rpcRows[0] : rpcRows;
    if (!row) {
      return errorResponse(
        req,
        "REPLACEMENT_FAILED",
        "Replacement transaction returned no result.",
        500,
      );
    }

    if (!row.replaced) {
      const reason = String(row.conflict_reason ?? "conflict");
      if (reason === "not_found") {
        return errorResponse(
          req,
          "NOT_FOUND",
          "Both documents must exist and belong to this application.",
          404,
        );
      }
      if (reason === "circular_chain") {
        return errorResponse(
          req,
          "CIRCULAR_REPLACEMENT",
          "Replacement would create a circular document history chain.",
          409,
        );
      }
      if (reason === "already_replaced") {
        return errorResponse(
          req,
          "REPLACEMENT_CONFLICT",
          "This document was already replaced by another request. Reload replacement history and retry.",
          409,
        );
      }
      if (reason === "document_deleting") {
        return errorResponse(
          req,
          "DOCUMENT_DELETING",
          "Cannot replace a document while deletion is in progress.",
          409,
        );
      }
      return errorResponse(
        req,
        "VALIDATION_ERROR",
        "Invalid document replacement request.",
        400,
      );
    }

    return jsonResponse(
      req,
      {
        replaced: true,
        alreadyReplaced: Boolean(row.already_replaced),
        oldDocumentId,
        newDocumentId,
        replacedAt: row.replaced_at,
        newDocumentStatus: newDoc.processing_status,
        historyPreserved: true,
      },
      200,
    );
  }

  return errorResponse(
    req,
    "NOT_FOUND",
    "Unknown research endpoint route.",
    404,
  );
}
