import {
  evaluateIntakeReadiness,
  mergeIntakeContext,
  resolveStructuredIntakeReadiness,
} from "../intake-chat/handler.ts";
import { handleResearchRequest } from "../research/handler.ts";
import {
  excerptMatchesScrapedContent,
  type ScrapedSourceForVerification,
  verifyAndNormalizeResearchOutput,
} from "./research_pipeline.ts";
import { canonicalizeUrl, classifySourceAuthority } from "./research_types.ts";
import {
  isSafePublicScrapeUrl,
  parseScrapedHtml,
  scrapePageWithScraperApi,
} from "./scraper_client.ts";
import {
  buildResearchQueries,
  rankAndDeduplicateSources,
  searchWithSerpApi,
} from "./serp_client.ts";

function assert(condition: boolean, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

Deno.test("canonicalizeUrl deduplicates tracking params and rejects unsafe schemes", () => {
  assert(
    canonicalizeUrl("https://jnanabhumi.ap.gov.in/apply/?utm_source=x#top") ===
      "https://jnanabhumi.ap.gov.in/apply",
    "Expected stripped tracking params and fragment",
  );
  assert(
    canonicalizeUrl("javascript:alert(1)") === null,
    "Must reject javascript: URLs",
  );
  assert(
    canonicalizeUrl("file:///etc/passwd") === null,
    "Must reject file: URLs",
  );
});

Deno.test("classifySourceAuthority ranks government > edu > org > supplementary", () => {
  const gov = classifySourceAuthority("https://jnanabhumi.ap.gov.in");
  const edu = classifySourceAuthority("https://admissions.stanford.edu");
  const org = classifySourceAuthority("https://scholarships.example.org");
  const blog = classifySourceAuthority("https://random-blog.example.com");

  assert(
    gov.authorityTier === 1,
    `Expected gov tier 1, got ${gov.authorityTier}`,
  );
  assert(
    edu.authorityTier === 2,
    `Expected edu tier 2, got ${edu.authorityTier}`,
  );
  assert(
    org.authorityTier === 5,
    `Expected org tier 5, got ${org.authorityTier}`,
  );
  assert(
    blog.authorityTier === 6,
    `Expected supplementary tier 6, got ${blog.authorityTier}`,
  );

  const ranked = rankAndDeduplicateSources([
    {
      url: "https://random-blog.example.com",
      canonicalUrl: "https://random-blog.example.com/",
      domain: "random-blog.example.com",
      title: "Blog",
      snippet: "",
      sourceKind: blog.sourceKind,
      authorityTier: blog.authorityTier,
      searchQuery: "q",
    },
    {
      url: "https://jnanabhumi.ap.gov.in",
      canonicalUrl: "https://jnanabhumi.ap.gov.in/",
      domain: "jnanabhumi.ap.gov.in",
      title: "Official Portal",
      snippet: "",
      sourceKind: gov.sourceKind,
      authorityTier: gov.authorityTier,
      searchQuery: "q",
    },
  ]);
  assert(ranked[0].authorityTier === 1, "Government source must rank first");
});

Deno.test("buildResearchQueries tailors dynamic queries across categories", () => {
  const scholarshipQueries = buildResearchQueries({
    categorySlug: "scholarship-application",
    applicationName: "Jnanabhumi Post Matric Scholarship",
    country: "India",
    stateOrRegion: "Andhra Pradesh",
    educationLevel: "Undergraduate Engineering",
    academicYearOrCycle: "2026-27",
  });
  assert(scholarshipQueries.length >= 2, "Expected multiple focused queries");
  assert(
    scholarshipQueries.some((q) => q.includes("Andhra Pradesh")),
    "Expected location in scholarship queries",
  );

  const certQueries = buildResearchQueries({
    categorySlug: "government-certificate",
    applicationName: "Income Certificate",
    country: "India",
    stateOrRegion: "Andhra Pradesh",
  });
  assert(
    certQueries.some((q) => /issuing authority|fees/i.test(q)),
    "Expected acquisition terms for government certificate query",
  );
});

Deno.test("isSafePublicScrapeUrl blocks SSRF targets", () => {
  const blocked = [
    "http://localhost:3000/secret",
    "http://127.0.0.1/admin",
    "http://10.0.0.5/internal",
    "http://172.16.0.1/meta",
    "http://192.168.1.10/router",
    "http://169.254.169.254/latest/meta-data/",
    "http://[::1]/secret",
    "https://user:pass@example.com/private",
    "file:///etc/hosts",
  ];
  for (const url of blocked) {
    assert(!isSafePublicScrapeUrl(url), `Must block SSRF URL: ${url}`);
  }
  assert(
    isSafePublicScrapeUrl("https://jnanabhumi.ap.gov.in/instructions"),
    "Must allow public HTTPS official URL",
  );
});

Deno.test("parseScrapedHtml extracts headings, links, lastUpdated and detects CAPTCHA blocks", async () => {
  const html = `
    <html>
      <head><title>Scholarship Portal</title></head>
      <body>
        <main>
          <h1>Required Documents</h1>
          <p>Applicants must submit Income Certificate issued by Tahsildar. Last updated: 15 Jan 2026.</p>
          <a href="/apply">Apply Online</a>
          <a href="/privacy">Privacy</a>
          <script>alert('xss')</script>
        </main>
      </body>
    </html>
  `;
  const parsed = await parseScrapedHtml("https://example.gov.in/info", html);
  assert(!parsed.blocked, "Normal page should not be marked blocked");
  assert(parsed.title === "Scholarship Portal", "Expected extracted title");
  assert(parsed.headings.includes("Required Documents"), "Expected heading");
  assert(!parsed.excerpt.includes("alert("), "Scripts must be stripped");
  assert(
    parsed.links.some((l) => l.url === "https://example.gov.in/apply"),
    "Expected resolved official action link",
  );
  assert(
    parsed.lastUpdatedText?.includes("15 Jan 2026") === true,
    "Expected extracted last updated text",
  );

  const blocked = await parseScrapedHtml(
    "https://example.gov.in/gate",
    "<html><title>Attention Required! | Cloudflare</title><body>Verify you are human captcha</body></html>",
  );
  assert(blocked.blocked, "CAPTCHA/anti-bot page must be detected as blocked");
});

Deno.test("SERP and Scraper clients fail safely when API keys are missing", async () => {
  const serpRes = await searchWithSerpApi("test query", {}, { apiKey: "" });
  assert(
    !serpRes.ok && serpRes.errorCode === "NOT_CONFIGURED",
    "Expected NOT_CONFIGURED",
  );

  const scrapeRes = await scrapePageWithScraperApi(
    "https://example.gov.in",
    {},
    { apiKey: "" },
  );
  assert(
    !scrapeRes.ok && scrapeRes.status === "failed",
    "Expected safe failure",
  );
});

Deno.test("deterministic verification prevents hallucinated URLs, fake excerpts, and hidden conflicts", () => {
  const sources: ScrapedSourceForVerification[] = [
    {
      id: "s1",
      url: "https://scholarships.ap.gov.in/guidelines",
      canonicalUrl: "https://scholarships.ap.gov.in/guidelines",
      domain: "scholarships.ap.gov.in",
      title: "Official AP Scholarship Guidelines",
      sourceKind: "official_government",
      authorityTier: 1,
      scrapeStatus: "scraped",
      extractedExcerpt:
        "Applicants must upload a valid Income Certificate issued by the Revenue Department within the last six months.",
      extractedHeadings: ["Documents Required"],
      extractedLinks: [
        {
          label: "Apply Online",
          url: "https://scholarships.ap.gov.in/apply",
        },
      ],
      lastUpdatedText: "2026",
    },
    {
      id: "s2",
      url: "https://blog.example.com/guide",
      canonicalUrl: "https://blog.example.com/guide",
      domain: "blog.example.com",
      title: "Unofficial Guide",
      sourceKind: "supplementary",
      authorityTier: 6,
      scrapeStatus: "scraped",
      extractedExcerpt: "You should also carry two extra passport photographs.",
      extractedHeadings: [],
      extractedLinks: [],
      lastUpdatedText: null,
    },
  ];

  assert(
    excerptMatchesScrapedContent(
      "valid Income Certificate issued by the Revenue Department",
      sources[0].extractedExcerpt,
    ),
    "Exact excerpt should match",
  );
  assert(
    !excerptMatchesScrapedContent(
      "Applicants must pay a $500 expedited fee to a private broker",
      sources[0].extractedExcerpt,
    ),
    "Fabricated excerpt must not match",
  );

  const output = verifyAndNormalizeResearchOutput(
    {
      officialApplicationUrl: "https://fake-portal.evil.example/apply",
      eligibilitySummary: "Engineering students.",
      overallNotes: "Check portal.",
      outdatedWarning: false,
      requirements: [
        {
          code: "income_certificate",
          claimTitle: "Income Certificate",
          documentName: "Income Certificate",
          description: "Proof of family income.",
          whyRequired: "Determines eligibility.",
          requirementScope: "required_for_all",
          requiredDocumentType: "income_certificate",
          verificationStatus: "verified",
          verificationReason: "Explicitly stated on official gov page.",
          evidence: [
            {
              sourceUrl: "https://scholarships.ap.gov.in/guidelines",
              excerpt:
                "Applicants must upload a valid Income Certificate issued by the Revenue Department",
            },
          ],
          acquisitionGuide: {
            issuingAuthority: "Revenue Department",
            onlineAvailable: true,
            onlinePortalUrl: "https://scholarships.ap.gov.in/apply",
            onlineSteps: ["Visit official portal"],
            officialFee: null,
            processingTime: null,
            actionLinks: [
              {
                label: "Apply Online",
                url: "https://scholarships.ap.gov.in/apply",
                linkType: "apply_online",
              },
              {
                label: "Fake Link",
                url: "https://hallucinated.example/scam",
                linkType: "download_form",
              },
            ],
          },
        },
        {
          code: "fake_cert",
          claimTitle: "Fake Broker Certificate",
          description: "Invented.",
          whyRequired: "Invented.",
          requirementScope: "required_for_all",
          requiredDocumentType: "other",
          verificationStatus: "verified",
          verificationReason: "Claimed verified.",
          evidence: [
            {
              sourceUrl: "https://scholarships.ap.gov.in/guidelines",
              excerpt: "Pay $500 to private broker immediately for clearance",
            },
          ],
        },
        {
          code: "blog_photo",
          claimTitle: "Extra Passport Photos",
          description: "Unofficial tip.",
          whyRequired: "Blog claim.",
          requirementScope: "optional",
          requiredDocumentType: "photo",
          verificationStatus: "verified",
          verificationReason: "Mentioned on blog.",
          evidence: [
            {
              sourceUrl: "https://blog.example.com/guide",
              excerpt: "You should also carry two extra passport photographs.",
            },
          ],
        },
        {
          code: "deadline_conflict",
          claimTitle: "Submission Deadline",
          description: "Sources disagree.",
          whyRequired: "Timing.",
          requirementScope: "required_for_all",
          requiredDocumentType: "other",
          verificationStatus: "conflicting",
          verificationReason: "Two pages list different dates.",
          conflictNotes: "Portal A says Jan 15; Portal B says Feb 01.",
          evidence: [],
        },
      ],
    },
    sources,
  );

  assert(
    output.summary.officialApplicationUrl === null,
    "Unverified fabricated officialApplicationUrl must be stripped",
  );
  const income = output.requirements.find((r) =>
    r.code === "income_certificate"
  )!;
  assert(
    income.verificationStatus === "verified",
    "Official matched excerpt stays verified",
  );
  assert(
    income.acquisitionGuide.feeAndTimeStatus === "not_confirmed",
    "Missing fee/time must be marked not_confirmed",
  );
  assert(
    income.acquisitionGuide.actionLinks.length === 1,
    "Hallucinated action link must be dropped",
  );

  const fake = output.requirements.find((r) => r.code === "fake_cert")!;
  assert(
    fake.verificationStatus === "unverified",
    "Fabricated excerpt must be downgraded from verified to unverified",
  );

  const blog = output.requirements.find((r) => r.code === "blog_photo")!;
  assert(
    blog.verificationStatus === "partially_verified",
    "Supplementary-only source must be downgraded to partially_verified",
  );

  const conflict = output.requirements.find((r) =>
    r.code === "deadline_conflict"
  )!;
  assert(
    conflict.verificationStatus === "conflicting" &&
      Boolean(conflict.conflictNotes),
    "Conflicts must be preserved and never silently resolved",
  );
});

Deno.test("intake readiness invalidates on edits and uses structured AI decision without forcing state on national docs", () => {
  const initial = mergeIntakeContext(
    {},
    {
      applicationName: "Engineering Scholarship",
      country: "India",
    },
    "scholarship-application",
  );
  // Direct context edits always invalidate prior readiness until AI reassesses.
  const invalidated = evaluateIntakeReadiness(initial);
  assert(
    !invalidated.readyForResearch,
    "Context edit must invalidate prior readiness until reassessed",
  );

  // AI asks for state on a state-specific scholarship -> not ready.
  const aiNeedsState = resolveStructuredIntakeReadiness(initial, {
    readyForResearch: false,
    missingFields: [{ key: "stateOrRegion", label: "State / region" }],
    optionalFields: [],
    readinessReason: "Scholarship eligibility varies by state.",
    followUpQuestions: ["Which state is this scholarship for?"],
  });
  assert(!aiNeedsState.readyForResearch, "AI decision false must block CTA");
  assert(
    aiNeedsState.missingFields.some((f) => f.key === "stateOrRegion"),
    "Expected AI-requested stateOrRegion missing",
  );

  // National PAN card + India -> AI marks ready without forcing stateOrRegion.
  const panContext = mergeIntakeContext(
    {},
    { applicationName: "PAN Card", country: "India" },
    "government-certificate",
  );
  const panReady = resolveStructuredIntakeReadiness(panContext, {
    readyForResearch: true,
    missingFields: [],
    optionalFields: [{ key: "stateOrRegion", label: "State / region" }],
    readinessReason: "PAN card is a national Indian application.",
    followUpQuestions: [],
  });
  assert(panReady.readyForResearch, "PAN card + India should be ready");
  assert(
    panReady.missingFields.length === 0,
    "PAN card must not force stateOrRegion",
  );
  assert(
    panReady.optionalFields.some((f) => f.key === "stateOrRegion"),
    "stateOrRegion should stay optional for PAN card",
  );

  // Even if AI says readyForResearch=true, missing country forces false.
  const missingCountry = resolveStructuredIntakeReadiness(
    { applicationName: "PAN Card" },
    {
      readyForResearch: true,
      missingFields: [],
      optionalFields: [],
      readinessReason: "Looks good.",
      followUpQuestions: [],
    },
  );
  assert(
    !missingCountry.readyForResearch,
    "Missing country without officialUrl must block readiness",
  );

  // Follow-up questions present -> never ready even if AI set readyForResearch=true.
  const hasFollowUp = resolveStructuredIntakeReadiness(panContext, {
    readyForResearch: true,
    missingFields: [],
    optionalFields: [],
    readinessReason: "Ready.",
    followUpQuestions: ["Is this a new PAN or correction?"],
  });
  assert(
    !hasFollowUp.readyForResearch,
    "Follow-up questions must keep readyForResearch false",
  );

  const corrected = mergeIntakeContext(
    initial,
    { stateOrRegion: "Andhra Pradesh", academicYearOrCycle: "2026-27" },
    "scholarship-application",
  );
  assert(
    corrected.applicationName === "Engineering Scholarship",
    "Prior fields must be preserved when adding new details",
  );
});

Deno.test("research endpoint requires auth and reports 503 when external API keys missing", async () => {
  const unauthRes = await handleResearchRequest(
    new Request("http://localhost/functions/v1/research/start", {
      method: "POST",
      body: JSON.stringify({}),
    }),
  );
  assert(
    unauthRes.status === 401,
    `Expected 401 without JWT, got ${unauthRes.status}`,
  );

  const missingKeyRes = await handleResearchRequest(
    new Request("http://localhost/functions/v1/research/start", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        intakeContext: {
          applicationName: "Income Certificate",
          country: "India",
        },
      }),
    }),
    {
      authenticateFn: () =>
        Promise.resolve({
          ok: true,
          context: {
            userId: "11111111-1111-1111-1111-111111111111",
            user: { id: "11111111-1111-1111-1111-111111111111" } as never,
            accessToken: "test",
            supabase: {} as never,
          },
        }),
      serviceClientFactory: () => ({} as never),
      serp: { apiKey: "" },
      scraper: { apiKey: "" },
    },
  );
  assert(
    missingKeyRes.status === 503,
    `Expected 503 when keys missing, got ${missingKeyRes.status}`,
  );
  const body = await missingKeyRes.json();
  assert(
    body.error?.code === "RESEARCH_PROVIDER_NOT_CONFIGURED",
    "Expected RESEARCH_PROVIDER_NOT_CONFIGURED",
  );
});
