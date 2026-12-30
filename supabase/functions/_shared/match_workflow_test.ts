import { handleResearchRequest } from "../research/handler.ts";
import { reconstructReplacementChains } from "./replacement_history.ts";
import { computeUnifiedScoreSummary } from "./scoring.ts";

function assert(condition: boolean, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const USER_ID = "11111111-1111-4111-8111-111111111111";
const APP_ID = "22222222-2222-4222-8222-222222222222";
const OTHER_APP_ID = "99999999-9999-4999-8999-999999999999";
const DOC_OLD = "33333333-3333-4333-8333-333333333333";
const DOC_MID = "66666666-6666-4666-8666-666666666666";
const DOC_NEW = "44444444-4444-4444-8444-444444444444";
const REQ_ID = "55555555-5555-4555-8555-555555555555";

function makeAuth(supabase: unknown) {
  return () =>
    Promise.resolve({
      ok: true as const,
      context: {
        userId: USER_ID,
        user: { id: USER_ID } as never,
        accessToken: "jwt-test",
        supabase: supabase as never,
      },
    });
}

function makeQueryMock(result: { data: unknown; error?: unknown }) {
  const chain: Record<string, unknown> = {};
  for (const m of ["select", "eq", "neq", "in", "order", "limit"]) {
    chain[m] = () => chain;
  }
  chain.maybeSingle = () => Promise.resolve(result);
  chain.single = () => Promise.resolve(result);
  chain.then = (resolve: (v: unknown) => unknown) =>
    Promise.resolve(result).then(resolve);
  return chain;
}

Deno.test("computeUnifiedScoreSummary preserves 40/30/30 scoring weights and separates user confirmations", () => {
  const summary = computeUnifiedScoreSummary({
    metrics: {
      totalRequirements: 2,
      satisfiedRequirements: 1,
      extractedDocumentCount: 1,
      documentsWithApplicantName: 1,
      expiredCount: 0,
      unreadableErrorCount: 0,
      unreadableWarningCount: 0,
      dateInconsistencyCount: 0,
      requirementViolationCount: 0,
      nameMismatchCount: 0,
    },
    userConfirmedMatchCount: 1,
    automatedVerifiedMatchCount: 1,
    classifiedOnlyCount: 0,
    uploadedOnlyCount: 0,
    probableMatchCount: 0,
    conflictingCount: 0,
  });

  assert(
    summary.automatedScore.max === 100,
    "Existing max score must remain 100",
  );
  assert(
    summary.automatedScore.components.map((c) => c.maxScore).join(",") ===
      "40,30,30",
    "Weights must stay 40/30/30",
  );
  assert(
    summary.automatedScore.total === 50,
    `Expected 20 + 15 + 15 = 50, got ${summary.automatedScore.total}`,
  );
  assert(
    summary.userConfirmedMatchCount === 1 &&
      /separately/i.test(summary.note),
    "User confirmation must remain clearly separated from automated verification",
  );
});

Deno.test("reconstructReplacementChains orders linear chains, detects cycles, and flags missing targets", () => {
  const linear = reconstructReplacementChains([
    {
      id: DOC_OLD,
      original_filename: "marksheet-v1.pdf",
      processing_status: "extracted",
      uploaded_at: "2026-12-01T00:00:00Z",
      is_active: false,
      replaced_by_document_id: DOC_MID,
      replaced_at: "2026-12-02T00:00:00Z",
    },
    {
      id: DOC_MID,
      original_filename: "marksheet-v2.pdf",
      processing_status: "extracted",
      uploaded_at: "2026-12-02T00:00:00Z",
      is_active: false,
      replaced_by_document_id: DOC_NEW,
      replaced_at: "2026-12-03T00:00:00Z",
    },
    {
      id: DOC_NEW,
      original_filename: "marksheet-v3.pdf",
      processing_status: "extracted",
      uploaded_at: "2026-12-03T00:00:00Z",
      is_active: true,
      replaced_by_document_id: null,
      replaced_at: null,
    },
  ]);

  assert(linear.chains.length === 1, "Expected 1 linear chain");
  assert(
    linear.chains[0].originalDocumentId === DOC_OLD &&
      linear.chains[0].activeDocumentId === DOC_NEW &&
      linear.chains[0].links.length === 2,
    "Expected DOC_OLD -> DOC_MID -> DOC_NEW",
  );
  assert(linear.activeDocuments.length === 1, "Only DOC_NEW is active");
  assert(!linear.hasCyclesDetected, "Linear chain has no cycle");

  const cyclic = reconstructReplacementChains([
    {
      id: DOC_OLD,
      original_filename: "a.pdf",
      processing_status: "extracted",
      uploaded_at: "2026-12-01T00:00:00Z",
      is_active: false,
      replaced_by_document_id: DOC_MID,
      replaced_at: "2026-12-02T00:00:00Z",
    },
    {
      id: DOC_MID,
      original_filename: "b.pdf",
      processing_status: "extracted",
      uploaded_at: "2026-12-02T00:00:00Z",
      is_active: false,
      replaced_by_document_id: DOC_OLD,
      replaced_at: "2026-12-03T00:00:00Z",
    },
  ]);
  assert(cyclic.hasCyclesDetected, "Cycle must be detected safely");
  assert(cyclic.chains[0].hasCycle, "Chain must flag hasCycle=true");

  const missing = reconstructReplacementChains([
    {
      id: DOC_OLD,
      original_filename: "orphan.pdf",
      processing_status: "extracted",
      uploaded_at: "2026-12-01T00:00:00Z",
      is_active: false,
      replaced_by_document_id: "77777777-7777-4777-8777-777777777777",
      replaced_at: "2026-12-02T00:00:00Z",
    },
  ]);
  assert(missing.chains[0].hasMissingTarget, "Missing target must be flagged");
});

Deno.test("GET /research/replacements enforces auth, ownership, and returns chains", async () => {
  const unauth = await handleResearchRequest(
    new Request(
      `http://localhost/functions/v1/research/replacements?applicationId=${APP_ID}`,
      { method: "GET" },
    ),
  );
  assert(unauth.status === 401, `Expected 401, got ${unauth.status}`);

  const crossUser = await handleResearchRequest(
    new Request(
      `http://localhost/functions/v1/research/replacements?applicationId=${APP_ID}`,
      { method: "GET" },
    ),
    {
      authenticateFn: makeAuth({
        from: () => makeQueryMock({ data: null }),
      }),
      serviceClientFactory: () => ({} as never),
    },
  );
  assert(crossUser.status === 404, `Expected 404, got ${crossUser.status}`);

  const valid = await handleResearchRequest(
    new Request(
      `http://localhost/functions/v1/research/replacements?applicationId=${APP_ID}`,
      { method: "GET" },
    ),
    {
      authenticateFn: makeAuth({
        from: (table: string) =>
          table === "applications"
            ? makeQueryMock({ data: { id: APP_ID } })
            : makeQueryMock({
              data: [
                {
                  id: DOC_OLD,
                  original_filename: "v1.pdf",
                  processing_status: "extracted",
                  uploaded_at: "2026-12-01T00:00:00Z",
                  is_active: false,
                  replaced_by_document_id: DOC_NEW,
                  replaced_at: "2026-12-02T00:00:00Z",
                },
                {
                  id: DOC_NEW,
                  original_filename: "v2.pdf",
                  processing_status: "extracted",
                  uploaded_at: "2026-12-02T00:00:00Z",
                  is_active: true,
                  replaced_by_document_id: null,
                  replaced_at: null,
                },
              ],
            }),
      }),
      serviceClientFactory: () => ({} as never),
    },
  );
  assert(valid.status === 200, `Expected 200, got ${valid.status}`);
  const body = await valid.json();
  assert(body.chains.length === 1, "Expected 1 chain");
  assert(
    body.chains[0].activeDocumentId === DOC_NEW,
    "Expected active DOC_NEW",
  );
});

Deno.test("reconstructReplacementChains orders linear chains, detects cycles, and flags missing targets", () => {
  const linear = reconstructReplacementChains([
    {
      id: DOC_OLD,
      original_filename: "marksheet-v1.pdf",
      processing_status: "extracted",
      uploaded_at: "2026-12-01T00:00:00Z",
      is_active: false,
      replaced_by_document_id: DOC_MID,
      replaced_at: "2026-12-02T00:00:00Z",
    },
    {
      id: DOC_MID,
      original_filename: "marksheet-v2.pdf",
      processing_status: "extracted",
      uploaded_at: "2026-12-02T00:00:00Z",
      is_active: false,
      replaced_by_document_id: DOC_NEW,
      replaced_at: "2026-12-03T00:00:00Z",
    },
    {
      id: DOC_NEW,
      original_filename: "marksheet-v3.pdf",
      processing_status: "extracted",
      uploaded_at: "2026-12-03T00:00:00Z",
      is_active: true,
      replaced_by_document_id: null,
      replaced_at: null,
    },
  ]);

  assert(linear.chains.length === 1, "Expected 1 linear chain");
  assert(
    linear.chains[0].originalDocumentId === DOC_OLD &&
      linear.chains[0].activeDocumentId === DOC_NEW &&
      linear.chains[0].links.length === 2,
    "Expected DOC_OLD -> DOC_MID -> DOC_NEW",
  );
  assert(linear.activeDocuments.length === 1, "Only DOC_NEW is active");
  assert(!linear.hasCyclesDetected, "Linear chain has no cycle");

  const cyclic = reconstructReplacementChains([
    {
      id: DOC_OLD,
      original_filename: "a.pdf",
      processing_status: "extracted",
      uploaded_at: "2026-12-01T00:00:00Z",
      is_active: false,
      replaced_by_document_id: DOC_MID,
      replaced_at: "2026-12-02T00:00:00Z",
    },
    {
      id: DOC_MID,
      original_filename: "b.pdf",
      processing_status: "extracted",
      uploaded_at: "2026-12-02T00:00:00Z",
      is_active: false,
      replaced_by_document_id: DOC_OLD,
      replaced_at: "2026-12-03T00:00:00Z",
    },
  ]);
  assert(cyclic.hasCyclesDetected, "Cycle must be detected safely");
  assert(cyclic.chains[0].hasCycle, "Chain must flag hasCycle=true");

  const missing = reconstructReplacementChains([
    {
      id: DOC_OLD,
      original_filename: "orphan.pdf",
      processing_status: "extracted",
      uploaded_at: "2026-12-01T00:00:00Z",
      is_active: false,
      replaced_by_document_id: "77777777-7777-4777-8777-777777777777",
      replaced_at: "2026-12-02T00:00:00Z",
    },
  ]);
  assert(missing.chains[0].hasMissingTarget, "Missing target must be flagged");
});

Deno.test("GET /research/replacements enforces auth, ownership, and returns chains", async () => {
  const unauth = await handleResearchRequest(
    new Request(
      `http://localhost/functions/v1/research/replacements?applicationId=${APP_ID}`,
      { method: "GET" },
    ),
  );
  assert(unauth.status === 401, `Expected 401, got ${unauth.status}`);

  const crossUser = await handleResearchRequest(
    new Request(
      `http://localhost/functions/v1/research/replacements?applicationId=${APP_ID}`,
      { method: "GET" },
    ),
    {
      authenticateFn: makeAuth({
        from: () => makeQueryMock({ data: null }),
      }),
      serviceClientFactory: () => ({} as never),
    },
  );
  assert(crossUser.status === 404, `Expected 404, got ${crossUser.status}`);

  const valid = await handleResearchRequest(
    new Request(
      `http://localhost/functions/v1/research/replacements?applicationId=${APP_ID}`,
      { method: "GET" },
    ),
    {
      authenticateFn: makeAuth({
        from: (table: string) =>
          table === "applications"
            ? makeQueryMock({ data: { id: APP_ID } })
            : makeQueryMock({
              data: [
                {
                  id: DOC_OLD,
                  original_filename: "v1.pdf",
                  processing_status: "extracted",
                  uploaded_at: "2026-12-01T00:00:00Z",
                  is_active: false,
                  replaced_by_document_id: DOC_NEW,
                  replaced_at: "2026-12-02T00:00:00Z",
                },
                {
                  id: DOC_NEW,
                  original_filename: "v2.pdf",
                  processing_status: "extracted",
                  uploaded_at: "2026-12-02T00:00:00Z",
                  is_active: true,
                  replaced_by_document_id: null,
                  replaced_at: null,
                },
              ],
            }),
      }),
      serviceClientFactory: () => ({} as never),
    },
  );
  assert(valid.status === 200, `Expected 200, got ${valid.status}`);
  const body = await valid.json();
  assert(body.chains.length === 1, "Expected 1 chain");
  assert(body.chains[0].activeDocumentId === DOC_NEW, "Expected active DOC_NEW");
});

Deno.test("POST /research/matches/confirm rejects unauthorized requests and invalid decisions", async () => {
  const unauth = await handleResearchRequest(
    new Request("http://localhost/functions/v1/research/matches/confirm", {
      method: "POST",
      body: JSON.stringify({}),
    }),
  );
  assert(unauth.status === 401, `Expected 401, got ${unauth.status}`);

  const invalidDecision = await handleResearchRequest(
    new Request("http://localhost/functions/v1/research/matches/confirm", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        documentId: DOC_OLD,
        applicationRequirementId: REQ_ID,
        decision: "force_official_verified",
      }),
    }),
    {
      authenticateFn: makeAuth({}),
      serviceClientFactory: () => ({} as never),
    },
  );
  assert(
    invalidDecision.status === 400,
    `Expected 400, got ${invalidDecision.status}`,
  );
});

Deno.test("POST /research/matches/confirm persists confirm, reject, and revert honestly", async () => {
  let savedPayload: Record<string, unknown> = {};
  const authClient = {
    from: (table: string) =>
      table === "documents"
        ? makeQueryMock({ data: { id: DOC_OLD, application_id: APP_ID } })
        : makeQueryMock({
          data: {
            id: REQ_ID,
            application_id: APP_ID,
            title: "Income Certificate",
          },
        }),
  };
  const serviceClient = {
    from: () => ({
      upsert: (payload: Record<string, unknown>) => {
        savedPayload = payload;
        return {
          select: () => ({
            single: () => Promise.resolve({ data: payload, error: null }),
          }),
        };
      },
    }),
  };

  for (const decision of ["confirm", "reject", "reset"] as const) {
    const res = await handleResearchRequest(
      new Request("http://localhost/functions/v1/research/matches/confirm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          documentId: DOC_OLD,
          applicationRequirementId: REQ_ID,
          decision,
        }),
      }),
      {
        authenticateFn: makeAuth(authClient),
        serviceClientFactory: () => serviceClient as never,
      },
    );
    assert(res.status === 200, `Expected 200 for ${decision}, got ${res.status}`);
    if (decision === "confirm") {
      assert(savedPayload.is_user_confirmed === true, "Must set confirmed flag");
      assert(
        savedPayload.lifecycle_stage === "checked",
        "User confirmation must not jump to automated 'verified' stage",
      );
    } else if (decision === "reject") {
      assert(savedPayload.match_status === "NOT_MATCHED", "Reject sets NOT_MATCHED");
    } else {
      assert(
        savedPayload.match_status === "NEEDS_USER_CONFIRMATION",
        "Reset returns to NEEDS_USER_CONFIRMATION",
      );
    }
  }
});

Deno.test("POST /research/replace handles cross-app rejection, idempotency, circular chain, and concurrent conflict via RPC", async () => {
  const crossAppAuth = {
    from: () => ({
      select: () => ({
        eq: (_col: string, val: string) => ({
          eq: () => ({
            maybeSingle: () =>
              Promise.resolve({
                data: {
                  id: val,
                  application_id: val === DOC_OLD ? APP_ID : OTHER_APP_ID,
                  processing_status: "uploaded",
                },
              }),
          }),
        }),
      }),
    }),
  };
  const crossRes = await handleResearchRequest(
    new Request("http://localhost/functions/v1/research/replace", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        applicationId: APP_ID,
        oldDocumentId: DOC_OLD,
        newDocumentId: DOC_NEW,
      }),
    }),
    {
      authenticateFn: makeAuth(crossAppAuth),
      serviceClientFactory: () => ({} as never),
    },
  );
  assert(crossRes.status === 404, `Expected 404 cross-app, got ${crossRes.status}`);

  const validAuth = {
    from: () => ({
      select: () => ({
        eq: (_col: string, val: string) => ({
          eq: () => ({
            maybeSingle: () =>
              Promise.resolve({
                data: {
                  id: val,
                  application_id: APP_ID,
                  processing_status: "uploaded",
                },
              }),
          }),
        }),
      }),
    }),
  };

  const makeRpc = (row: Record<string, unknown>) => ({
    rpc: () => Promise.resolve({ data: [row], error: null }),
  });

  // 1. Idempotent retry
  const retryRes = await handleResearchRequest(
    new Request("http://localhost/functions/v1/research/replace", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        applicationId: APP_ID,
        oldDocumentId: DOC_OLD,
        newDocumentId: DOC_NEW,
      }),
    }),
    {
      authenticateFn: makeAuth(validAuth),
      serviceClientFactory: () =>
        makeRpc({
          replaced: true,
          already_replaced: true,
          conflict_reason: null,
          replaced_at: "2026-12-30T10:00:00Z",
        }) as never,
    },
  );
  assert(retryRes.status === 200, "Idempotent retry should return 200");
  const retryBody = await retryRes.json();
  assert(retryBody.alreadyReplaced === true, "Expected alreadyReplaced=true");

  // 2. Concurrent replacement conflict
  const conflictRes = await handleResearchRequest(
    new Request("http://localhost/functions/v1/research/replace", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        applicationId: APP_ID,
        oldDocumentId: DOC_OLD,
        newDocumentId: DOC_NEW,
      }),
    }),
    {
      authenticateFn: makeAuth(validAuth),
      serviceClientFactory: () =>
        makeRpc({
          replaced: false,
          already_replaced: false,
          conflict_reason: "already_replaced",
          replaced_at: "2026-12-30T10:00:00Z",
        }) as never,
    },
  );
  assert(conflictRes.status === 409, "Concurrent conflict must return 409");

  // 3. Circular chain protection
  const cycleRes = await handleResearchRequest(
    new Request("http://localhost/functions/v1/research/replace", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        applicationId: APP_ID,
        oldDocumentId: DOC_OLD,
        newDocumentId: DOC_NEW,
      }),
    }),
    {
      authenticateFn: makeAuth(validAuth),
      serviceClientFactory: () =>
        makeRpc({
          replaced: false,
          already_replaced: false,
          conflict_reason: "circular_chain",
          replaced_at: null,
        }) as never,
    },
  );
  assert(cycleRes.status === 409, "Circular chain must return 409");
});

Deno.test("B & F: POST /research/promote blocks cross-app promotion with 409 and deduplicates retries", async () => {
  const JOB_PAN = "88888888-8888-4888-8888-888888888888";
  const REQ_PAN = "77777777-7777-4777-8777-777777777777";
  let upsertOptions: Record<string, unknown> | null = null;
  let bindCalls = 0;

  // B: PAN Card job bound to APP_ID (PAN app) CANNOT be promoted into OTHER_APP_ID (NSRIT app)
  const crossPromote = await handleResearchRequest(
    new Request("http://localhost/functions/v1/research/promote", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        jobId: JOB_PAN,
        applicationId: OTHER_APP_ID,
      }),
    }),
    {
      authenticateFn: makeAuth({
        from: (table: string) => {
          if (table === "research_jobs") {
            return makeQueryMock({
              data: { id: JOB_PAN, application_id: APP_ID },
            });
          }
          if (table === "applications") {
            return makeQueryMock({ data: { id: OTHER_APP_ID } });
          }
          return makeQueryMock({ data: [] });
        },
      }),
      serviceClientFactory: () => ({} as never),
    },
  );
  assert(
    crossPromote.status === 409,
    `Expected 409 CROSS_APPLICATION_CONFLICT, got ${crossPromote.status}`,
  );
  const crossBody = await crossPromote.json();
  assert(
    crossBody?.error?.code === "CROSS_APPLICATION_CONFLICT",
    "Expected CROSS_APPLICATION_CONFLICT error code",
  );

  // F: Retrying promotion on standalone job binds atomically and upserts with ignoreDuplicates=true
  let promoteAppReqQueryCount = 0;
  const makePromoteService = () => ({
    from: (table: string) => {
      if (table === "research_jobs") {
        const chain: Record<string, unknown> = {};
        chain.update = () => {
          bindCalls++;
          return chain;
        };
        for (const m of ["eq", "is", "select"]) {
          chain[m] = () => chain;
        }
        chain.maybeSingle = () =>
          Promise.resolve({
            data: { id: JOB_PAN, application_id: APP_ID },
            error: null,
          });
        return chain;
      }
      if (table === "application_requirements") {
        return {
          upsert: (_rows: unknown, opts: Record<string, unknown>) => {
            upsertOptions = opts;
            return Promise.resolve({ error: null });
          },
        };
      }
      return {
        update: () => {
          const chain: Record<string, unknown> = {};
          chain.eq = () => chain;
          chain.then = (resolve: (v: unknown) => unknown) =>
            Promise.resolve({ error: null }).then(resolve);
          return chain;
        },
      };
    },
  });

  const retryPromote = await handleResearchRequest(
    new Request("http://localhost/functions/v1/research/promote", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jobId: JOB_PAN, applicationId: APP_ID }),
    }),
    {
      authenticateFn: makeAuth({
        from: (table: string) => {
          if (table === "research_jobs") {
            return makeQueryMock({
              data: { id: JOB_PAN, application_id: null },
            });
          }
          if (table === "applications") {
            return makeQueryMock({ data: { id: APP_ID } });
          }
          if (table === "research_requirements") {
            return makeQueryMock({
              data: [
                {
                  id: REQ_PAN,
                  code: "pan_poi",
                  document_name: "Proof of Identity",
                  claim_title: "Proof of Identity",
                  description: "Identity proof",
                  why_required: "Verify identity",
                  required_document_type: "national_id",
                  requirement_scope: "required_for_all",
                  accepted_formats: ["application/pdf"],
                  validity_guidance: null,
                  official_source_url: "https://www.incometax.gov.in",
                  verification_status: "verified",
                  verification_reason: "Official guide",
                  supporting_evidence: [],
                  acquisition_guide: {},
                },
              ],
            });
          }
          if (table === "application_requirements") {
            promoteAppReqQueryCount += 1;
            return makeQueryMock({
              data: promoteAppReqQueryCount === 1
                ? []
                : [{ id: REQ_ID, code: "pan_poi" }],
            });
          }
          return makeQueryMock({ data: null });
        },
      }),
      serviceClientFactory: () => makePromoteService() as never,
    },
  );
  assert(
    retryPromote.status === 200,
    `Expected 200 on idempotent promote, got ${retryPromote.status}`,
  );
  assert(bindCalls === 1, "Standalone job must bind to target application");
  assert(
    (upsertOptions as { onConflict?: string; ignoreDuplicates?: boolean } | null)
        ?.onConflict === "application_id,code" &&
      (upsertOptions as { ignoreDuplicates?: boolean } | null)
          ?.ignoreDuplicates === true,
    "Promotion upsert must deduplicate on (application_id, code) with ignoreDuplicates=true",
  );
});

Deno.test("C: POST /research/matches/confirm rejects cross-application document & requirement with 409", async () => {
  const res = await handleResearchRequest(
    new Request("http://localhost/functions/v1/research/matches/confirm", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        documentId: DOC_OLD,
        applicationRequirementId: REQ_ID,
        decision: "confirm",
      }),
    }),
    {
      authenticateFn: makeAuth({
        from: (table: string) =>
          table === "documents"
            ? makeQueryMock({ data: { id: DOC_OLD, application_id: APP_ID } })
            : makeQueryMock({
              data: {
                id: REQ_ID,
                application_id: OTHER_APP_ID,
                title: "NSRIT Requirement",
              },
            }),
      }),
      serviceClientFactory: () => ({} as never),
    },
  );
  assert(res.status === 409, `Expected 409, got ${res.status}`);
  const body = await res.json();
  assert(
    body?.error?.code === "CROSS_APPLICATION_CONFLICT",
    "Expected CROSS_APPLICATION_CONFLICT for mismatched doc/req",
  );
});

Deno.test("D & G: POST /research/match excludes inactive & cross-app docs while keeping legitimate NSRIT docs", async () => {
  const res = await handleResearchRequest(
    new Request("http://localhost/functions/v1/research/match", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ applicationId: APP_ID }),
    }),
    {
      authenticateFn: makeAuth({
        from: (table: string) => {
          if (table === "applications") {
            return makeQueryMock({ data: { id: APP_ID } });
          }
          if (table === "documents") {
            return makeQueryMock({
              data: [
                {
                  id: DOC_OLD,
                  application_id: APP_ID,
                  document_type: "marksheet",
                  mime_type: "application/pdf",
                  processing_status: "extracted",
                  uploaded_at: "2026-12-01T00:00:00Z",
                  is_active: false,
                },
                {
                  id: DOC_MID,
                  application_id: OTHER_APP_ID,
                  document_type: "marksheet",
                  mime_type: "application/pdf",
                  processing_status: "extracted",
                  uploaded_at: "2026-12-02T00:00:00Z",
                  is_active: true,
                },
                {
                  id: DOC_NEW,
                  application_id: APP_ID,
                  document_type: "marks_statement_cum_certificate",
                  mime_type: "application/pdf",
                  processing_status: "extracted",
                  uploaded_at: "2026-12-03T00:00:00Z",
                  is_active: true,
                },
              ],
            });
          }
          if (table === "application_requirements") {
            return makeQueryMock({
              data: [
                {
                  id: REQ_ID,
                  code: "marks_statement_cum_certificate",
                  title: "Marks Statement Cum Certificate",
                  description: "Class 12 marks statement",
                  required_document_type: "marks_statement_cum_certificate",
                  is_mandatory: true,
                  status: "confirmed",
                  accepted_formats: ["application/pdf"],
                  validation_rules: {},
                },
              ],
            });
          }
          if (table === "extraction_results") {
            return makeQueryMock({
              data: [
                {
                  document_id: DOC_NEW,
                  extraction_status: "succeeded",
                  extracted_data: { qualityStatus: "ok", fields: {} },
                  created_at: "2026-12-03T00:01:00Z",
                },
              ],
            });
          }
          return makeQueryMock({ data: null });
        },
      }),
      serviceClientFactory: () => ({
        from: () => ({
          upsert: () => Promise.resolve({ error: null }),
        }),
      } as never),
    },
  );
  assert(res.status === 200, `Expected 200, got ${res.status}`);
  const body = await res.json();
  const matchedDocIds = new Set(
    (body.matches as Array<{ documentId: string }>).map((m) => m.documentId),
  );
  assert(!matchedDocIds.has(DOC_OLD), "Inactive replaced doc must be excluded");
  assert(!matchedDocIds.has(DOC_MID), "Cross-app doc must be excluded");
  assert(
    matchedDocIds.has(DOC_NEW),
    "Legitimate active NSRIT doc must still be matched",
  );
});

Deno.test("auto-import regression suite: multi-import, preserves edits & unverified status, cross-user 404, partial retry, and empty results", async () => {
  const JOB_ID = "88888888-8888-4888-8888-888888888888";
  const REQ_1 = "77777777-7777-4777-8777-777777777771";
  const REQ_2 = "77777777-7777-4777-8777-777777777772";
  const REQ_3 = "77777777-7777-4777-8777-777777777773";

  // 7. Cross-user linking rejected with 404
  const crossUser = await handleResearchRequest(
    new Request("http://localhost/functions/v1/research/promote", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jobId: JOB_ID, applicationId: APP_ID }),
    }),
    {
      authenticateFn: makeAuth({
        from: () => makeQueryMock({ data: null }),
      }),
      serviceClientFactory: () => ({} as never),
    },
  );
  assert(crossUser.status === 404, "Cross-user linking must return 404");

  // 3, 5, 6. Multiple requirements imported; existing manual row skipped; unverified stays unverified & proposed
  let insertedRows: Array<Record<string, unknown>> = [];
  let appReqQueryCall = 0;
  let linkAttempt = 0;

  const makeMultiRes = (failSecondLink: boolean) =>
    handleResearchRequest(
      new Request("http://localhost/functions/v1/research/promote", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jobId: JOB_ID, applicationId: APP_ID }),
      }),
      {
        authenticateFn: makeAuth({
          from: (table: string) => {
            if (table === "research_jobs") {
              return makeQueryMock({ data: { id: JOB_ID, application_id: null } });
            }
            if (table === "applications") {
              return makeQueryMock({ data: { id: APP_ID } });
            }
            if (table === "research_requirements") {
              return makeQueryMock({
                data: [
                  {
                    id: REQ_1,
                    code: "poi_pan",
                    document_name: "Proof of Identity",
                    claim_title: "Proof of Identity",
                    description: "Identity proof",
                    why_required: "Verify identity",
                    required_document_type: "national_id",
                    requirement_scope: "required_for_all",
                    accepted_formats: ["application/pdf"],
                    validity_guidance: null,
                    official_source_url: "https://www.incometax.gov.in",
                    verification_status: "verified",
                    verification_reason: "Verified on portal",
                    supporting_evidence: [],
                    acquisition_guide: {},
                  },
                  {
                    id: REQ_2,
                    code: "poa_pan",
                    document_name: "Proof of Address",
                    claim_title: "Proof of Address",
                    description: "Address proof",
                    why_required: "Verify address",
                    required_document_type: "address_proof",
                    requirement_scope: "required_for_all",
                    accepted_formats: ["application/pdf"],
                    validity_guidance: null,
                    official_source_url: null,
                    verification_status: "unverified",
                    verification_reason: "Could not confirm online",
                    supporting_evidence: [],
                    acquisition_guide: {},
                  },
                  {
                    id: REQ_3,
                    code: "dob_pan",
                    document_name: "Proof of DOB",
                    claim_title: "Proof of DOB",
                    description: "Birth date proof",
                    why_required: "Verify birth date",
                    required_document_type: "birth_certificate",
                    requirement_scope: "required_for_all",
                    accepted_formats: ["application/pdf"],
                    validity_guidance: null,
                    official_source_url: null,
                    verification_status: "partially_verified",
                    verification_reason: "Matched secondary source",
                    supporting_evidence: [],
                    acquisition_guide: {},
                  },
                ],
              });
            }
            if (table === "application_requirements") {
              appReqQueryCall += 1;
              if (appReqQueryCall % 2 === 1) {
                // Pre-existing query: poi_pan was manually edited already!
                return makeQueryMock({
                  data: [{ id: "existing-poi-id", code: "poi_pan" }],
                });
              }
              return makeQueryMock({
                data: [
                  { id: "existing-poi-id", code: "poi_pan" },
                  { id: "new-poa-id", code: "poa_pan" },
                  { id: "new-dob-id", code: "dob_pan" },
                ],
              });
            }
            return makeQueryMock({ data: null });
          },
        }),
        serviceClientFactory: () =>
          ({
            from: (table: string) => {
              if (table === "research_jobs") {
                const chain: Record<string, unknown> = {};
                for (const m of ["update", "eq", "is", "select"]) {
                  chain[m] = () => chain;
                }
                chain.maybeSingle = () =>
                  Promise.resolve({
                    data: { id: JOB_ID, application_id: APP_ID },
                    error: null,
                  });
                return chain;
              }
              if (table === "application_requirements") {
                return {
                  upsert: (rows: Array<Record<string, unknown>>) => {
                    insertedRows = rows;
                    return Promise.resolve({ error: null });
                  },
                };
              }
              return {
                update: () => {
                  linkAttempt += 1;
                  const shouldFail = failSecondLink && linkAttempt === 2;
                  const chain: Record<string, unknown> = {};
                  chain.eq = () => chain;
                  chain.then = (resolve: (v: unknown) => unknown) =>
                    Promise.resolve(
                      shouldFail ? { error: { message: "temp" } } : { error: null },
                    ).then(resolve);
                  return chain;
                },
              };
            },
          }) as never,
      },
    );

  // 9. Partial failure returns 500 PARTIAL_IMPORT_FAILED (retryable)
  const partial = await makeMultiRes(true);
  assert(partial.status === 500, `Expected 500 partial, got ${partial.status}`);
  const partialBody = await partial.json();
  assert(
    partialBody?.error?.code === "PARTIAL_IMPORT_FAILED" &&
      partialBody?.error?.details?.retryable === true,
    "Partial link failure must return retryable PARTIAL_IMPORT_FAILED",
  );
  assert(
    insertedRows.length === 2 &&
      !insertedRows.some((r) => r.code === "poi_pan"),
    "Pre-existing manually edited requirement must NOT be overwritten",
  );
  const poaRow = insertedRows.find((r) => r.code === "poa_pan");
  assert(
    poaRow?.status === "proposed" &&
      poaRow?.provenance_status === "ai_proposed" &&
      (
        (poaRow?.validation_rules as {
          researchMetadata?: { verificationStatus?: string };
        })?.researchMetadata?.verificationStatus
      ) === "unverified",
    "Unverified requirements must retain unverified status and proposed state",
  );

  // Retry succeeds cleanly with accurate newlyImported vs skippedExisting counts
  const retried = await makeMultiRes(false);
  assert(retried.status === 200, `Expected 200 retry, got ${retried.status}`);
  const retriedBody = await retried.json();
  assert(
    retriedBody.newlyImportedCount === 2 &&
      retriedBody.skippedExistingCount === 1 &&
      retriedBody.promotedCount === 3 &&
      retriedBody.boundApplicationId === APP_ID,
    "Expected accurate newlyImported=2, skippedExisting=1, promotedCount=3",
  );

  // 10. Empty research results bind cleanly and return 0 imported
  const emptyRes = await handleResearchRequest(
    new Request("http://localhost/functions/v1/research/promote", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jobId: JOB_ID, applicationId: APP_ID }),
    }),
    {
      authenticateFn: makeAuth({
        from: (table: string) => {
          if (table === "research_jobs") {
            return makeQueryMock({ data: { id: JOB_ID, application_id: APP_ID } });
          }
          if (table === "applications") {
            return makeQueryMock({ data: { id: APP_ID } });
          }
          return makeQueryMock({ data: [] });
        },
      }),
      serviceClientFactory: () => ({} as never),
    },
  );
  assert(emptyRes.status === 200, "Empty research must return 200");
  const emptyBody = await emptyRes.json();
  assert(
    emptyBody.promotedCount === 0 && emptyBody.links.length === 0,
    "Empty research must report 0 promoted requirements",
  );
});
