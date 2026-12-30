import type { SupabaseClient, User } from "@supabase/supabase-js";
import type { AuthenticatedContext } from "../_shared/auth.ts";
import { handleAnalyzeRequest } from "./handler.ts";

function assert(condition: boolean, message: string): asserts condition {
  if (!condition) {
    throw new Error(message);
  }
}

const APP_ID = "22222222-2222-4222-8222-222222222222";
const APP_2_ID = "44444444-4444-4444-8444-444444444444";
const USER_ID = "33333333-3333-4333-8333-333333333333";
const DOC_1_ID = "11111111-1111-4111-8111-111111111111";
const DOC_2_ID = "77777777-7777-4777-8777-777777777777";
const OTHER_APP_DOC_ID = "88888888-8888-4888-8888-888888888888";

interface SimLockRow {
  user_id: string;
  lock_token: string;
  lock_generation: number;
  expires_at_ms: number;
}

interface SimRunRow {
  id: string;
  application_id: string;
  is_stale: boolean;
  overall_readiness: string;
  readiness_score: number;
}

function createAnalyzeMocks(options: {
  ownedApps?: string[];
  reqStatus?: "proposed" | "confirmed";
  systemTemplates?: Array<Record<string, unknown>>;
  docs?: Array<{
    id: string;
    document_type: string;
    processing_status: string;
    uploaded_at: string;
    processing_started_at?: string | null;
  }>;
  extractions?: Array<Record<string, unknown>>;
  priorRuns?: SimRunRow[];
  failFindingsInsert?: boolean;
  sharedLocks?: Map<string, SimLockRow>;
  sharedRuns?: SimRunRow[];
  nowMs?: () => number;
}) {
  const ownedApps = new Set(options.ownedApps ?? [APP_ID]);
  const insertedRuns: Array<Record<string, unknown>> = [];
  const insertedFindings: Array<Record<string, unknown>> = [];
  const staleUpdates: Array<Record<string, unknown>> = [];
  const lockEvents: string[] = [];
  const locks = options.sharedLocks ?? new Map<string, SimLockRow>();
  const runs = options.sharedRuns ??
    (options.priorRuns ? [...options.priorRuns] : [
      {
        id: "old-run-1",
        application_id: APP_ID,
        is_stale: false,
        overall_readiness: "ready",
        readiness_score: 100,
      },
    ]);
  const nowMs = options.nowMs ?? (() => Date.now());

  const docs = options.docs ?? [
    {
      id: DOC_1_ID,
      document_type: "passport",
      processing_status: "extracted",
      uploaded_at: "2026-12-10T00:00:00Z",
    },
  ];
  const docTokens = new Map<string, string>();

  const extractions = options.extractions ?? [
    {
      document_id: DOC_1_ID,
      extraction_status: "succeeded",
      extracted_data: {
        qualityStatus: "ok",
        qualityIssues: [],
        fields: {
          applicantName: "Alex Rivera",
          expiryDate: "2031-01-01",
        },
      },
    },
  ];

  const mockSupabase = {
    from: (table: string) => {
      if (table === "applications") {
        return {
          select: () => ({
            eq: (_col: string, appId: string) => ({
              eq: () => ({
                maybeSingle: () =>
                  Promise.resolve({
                    data: ownedApps.has(appId)
                      ? { id: appId, application_type_id: "type-1" }
                      : null,
                    error: null,
                  }),
              }),
            }),
          }),
        };
      }

      if (table === "application_requirements") {
        return {
          select: () => ({
            eq: () => ({
              eq: () =>
                Promise.resolve({
                  data: [
                    {
                      id: "req-1",
                      code: "valid_passport",
                      title: "Valid Passport",
                      required_document_type: "passport",
                      validation_rules: { mustBeUnexpired: true },
                      status: options.reqStatus ?? "confirmed",
                    },
                  ],
                  error: null,
                }),
            }),
          }),
        };
      }

      if (table === "requirement_templates") {
        return {
          select: () => ({
            eq: () => ({
              eq: () =>
                Promise.resolve({
                  data: options.systemTemplates ?? [],
                  error: null,
                }),
            }),
          }),
        };
      }

      if (table === "documents") {
        return {
          select: () => ({
            eq: (_c1: string, idOrApp: string) => ({
              eq: () => ({
                order: () => Promise.resolve({ data: docs, error: null }),
                maybeSingle: () => {
                  const found = docs.find((d) => d.id === idOrApp);
                  return Promise.resolve({
                    data: found
                      ? {
                        ...found,
                        application_id: APP_ID,
                        user_id: USER_ID,
                        original_filename: "doc.pdf",
                        storage_path: `${USER_ID}/${APP_ID}/doc.pdf`,
                        mime_type: "application/pdf",
                        file_size: 1024,
                      }
                      : null,
                    error: null,
                  });
                },
              }),
            }),
          }),
        };
      }

      if (table === "extraction_results") {
        return {
          select: () => ({
            in: () => ({
              order: () => Promise.resolve({ data: extractions, error: null }),
            }),
          }),
        };
      }

      throw new Error(`Unexpected select table ${table}`);
    },
    storage: {
      from: () => ({
        createSignedUrl: () =>
          Promise.resolve({
            data: { signedUrl: "https://storage.local/signed-doc" },
            error: null,
          }),
      }),
    },
  } as unknown as SupabaseClient;

  const mockServiceClient = {
    rpc: (fnName: string, args: Record<string, unknown>) => {
      const appId = String(args.p_application_id ?? "");
      const userId = String(args.p_user_id ?? "");
      const lockToken = String(args.p_lock_token ?? "");
      const docId = String(args.p_document_id ?? "");
      const procToken = String(args.p_processing_token ?? "");
      const currentNow = nowMs();

      if (fnName === "consume_gemini_rate_limits") {
        return Promise.resolve({
          data: [{
            allowed: true,
            blocked_bucket: null,
            current_count: 1,
            retry_after_seconds: 0,
          }],
          error: null,
        });
      }

      if (fnName === "acquire_application_analysis_lock") {
        lockEvents.push(`acquire:${appId}`);
        if (!ownedApps.has(appId) || userId !== USER_ID) {
          return Promise.resolve({
            data: null,
            error: { message: "Application not found or not owned by user." },
          });
        }
        const leaseSecs = Number(args.p_lease_seconds ?? 180);
        const expiresAtMs = currentNow + leaseSecs * 1000;
        const existing = locks.get(appId);
        if (!existing || existing.expires_at_ms <= currentNow) {
          locks.set(appId, {
            user_id: userId,
            lock_token: lockToken,
            lock_generation: existing ? existing.lock_generation + 1 : 1,
            expires_at_ms: expiresAtMs,
          });
          return Promise.resolve({
            data: [
              {
                acquired: true,
                expires_at: new Date(expiresAtMs).toISOString(),
              },
            ],
            error: null,
          });
        }
        return Promise.resolve({
          data: [
            {
              acquired: false,
              expires_at: new Date(existing.expires_at_ms).toISOString(),
            },
          ],
          error: null,
        });
      }

      if (fnName === "renew_application_analysis_lock") {
        lockEvents.push(`renew:${appId}`);
        const leaseSecs = Number(args.p_lease_seconds ?? 180);
        const existing = locks.get(appId);
        if (
          existing &&
          existing.user_id === userId &&
          existing.lock_token === lockToken &&
          existing.expires_at_ms > currentNow
        ) {
          existing.expires_at_ms = currentNow + leaseSecs * 1000;
          return Promise.resolve({
            data: [
              {
                valid: true,
                lock_generation: existing.lock_generation,
                expires_at: new Date(existing.expires_at_ms).toISOString(),
              },
            ],
            error: null,
          });
        }
        return Promise.resolve({
          data: [{ valid: false, lock_generation: null, expires_at: null }],
          error: null,
        });
      }

      if (fnName === "persist_fenced_verification_run") {
        lockEvents.push(`persist:${appId}`);
        const existing = locks.get(appId);
        if (
          !existing ||
          existing.user_id !== userId ||
          existing.lock_token !== lockToken ||
          existing.expires_at_ms <= currentNow
        ) {
          return Promise.resolve({
            data: null,
            error: { message: "STALE_ANALYSIS_LOCK", code: "40001" },
          });
        }
        if (options.failFindingsInsert) {
          return Promise.resolve({
            data: null,
            error: { message: "simulated findings transaction failure" },
          });
        }

        let invalidatedCount = 0;
        if (args.p_invalidate_previous === true) {
          for (const r of runs) {
            if (r.application_id === appId && !r.is_stale) {
              r.is_stale = true;
              staleUpdates.push({ id: r.id, is_stale: true });
              invalidatedCount++;
            }
          }
        }

        const runId = `run-new-${runs.length + 1}`;
        const newRun: SimRunRow = {
          id: runId,
          application_id: appId,
          is_stale: false,
          overall_readiness: String(args.p_overall_readiness ?? "ready"),
          readiness_score: Number(args.p_readiness_score ?? 0),
        };
        runs.push(newRun);
        insertedRuns.push(newRun as unknown as Record<string, unknown>);

        const inputFindings = Array.isArray(args.p_findings)
          ? (args.p_findings as Array<Record<string, unknown>>)
          : [];
        const persistedFindings = inputFindings.map((f, idx) => {
          const row = {
            id: `finding-${runs.length}-${idx + 1}`,
            verification_run_id: runId,
            ...f,
          };
          insertedFindings.push(row);
          return row;
        });

        return Promise.resolve({
          data: [
            {
              verification_run_id: runId,
              invalidated_run_count: invalidatedCount,
              findings: persistedFindings,
            },
          ],
          error: null,
        });
      }

      if (fnName === "release_application_analysis_lock") {
        lockEvents.push(`release:${appId}`);
        const existing = locks.get(appId);
        if (
          existing &&
          existing.user_id === userId &&
          existing.lock_token === lockToken
        ) {
          locks.delete(appId);
          return Promise.resolve({ data: true, error: null });
        }
        return Promise.resolve({ data: false, error: null });
      }

      if (fnName === "claim_document_extraction_lock") {
        const doc = docs.find((d) => d.id === docId);
        if (!doc) {
          return Promise.resolve({
            data: null,
            error: { message: "Document not found" },
          });
        }
        if (doc.processing_status !== "processing") {
          doc.processing_status = "processing";
          doc.processing_started_at = new Date(currentNow).toISOString();
          docTokens.set(docId, procToken);
          return Promise.resolve({
            data: [{ claimed: true, processing_generation: 1 }],
            error: null,
          });
        }
        return Promise.resolve({
          data: [{ claimed: false, processing_generation: 1 }],
          error: null,
        });
      }

      if (fnName === "renew_document_extraction_lock") {
        const valid = docTokens.get(docId) === procToken;
        return Promise.resolve({ data: valid, error: null });
      }

      if (fnName === "complete_document_extraction_fenced") {
        if (docTokens.get(docId) !== procToken) {
          return Promise.resolve({
            data: null,
            error: { message: "STALE_EXTRACTION_LOCK", code: "40001" },
          });
        }
        const doc = docs.find((d) => d.id === docId);
        if (doc) {
          doc.document_type = String(args.p_document_type ?? "unknown");
          doc.processing_status = String(args.p_next_status ?? "extracted");
        }
        docTokens.delete(docId);
        return Promise.resolve({
          data: [{ extraction_result_id: "ext-1" }],
          error: null,
        });
      }

      if (fnName === "fail_document_extraction_fenced") {
        if (docTokens.get(docId) === procToken) {
          docTokens.delete(docId);
          return Promise.resolve({ data: true, error: null });
        }
        return Promise.resolve({ data: false, error: null });
      }

      return Promise.resolve({
        data: null,
        error: { message: `Unexpected RPC ${fnName}` },
      });
    },
  } as unknown as SupabaseClient;

  const authCtx: AuthenticatedContext = {
    user: { id: USER_ID } as User,
    userId: USER_ID,
    supabase: mockSupabase,
    accessToken: "jwt",
  };

  return {
    authCtx,
    mockServiceClient,
    insertedRuns,
    insertedFindings,
    staleUpdates,
    lockEvents,
    locks,
    runs,
  };
}

Deno.test("POST /analyze rejects unauthenticated requests", async () => {
  const req = new Request("http://localhost/functions/v1/analyze", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ applicationId: APP_ID }),
  });
  const res = await handleAnalyzeRequest(req);
  assert(res.status === 401, `Expected 401, got ${res.status}`);
});

Deno.test("POST /analyze rejects cross-user unowned application before lock RPC", async () => {
  const { authCtx, mockServiceClient, lockEvents } = createAnalyzeMocks({
    ownedApps: [],
  });

  const req = new Request("http://localhost/functions/v1/analyze", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ applicationId: APP_ID }),
  });

  const res = await handleAnalyzeRequest(req, {
    authenticateFn: () => Promise.resolve({ ok: true, context: authCtx }),
    serviceClientFactory: () => mockServiceClient,
  });

  assert(res.status === 404, `Expected 404, got ${res.status}`);
  assert(
    lockEvents.length === 0,
    "Lock RPC must never be called for unowned application",
  );
});

Deno.test("POST /analyze rejects client-supplied lockToken", async () => {
  const { authCtx, mockServiceClient, lockEvents } = createAnalyzeMocks({});

  const req = new Request("http://localhost/functions/v1/analyze", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      applicationId: APP_ID,
      lockToken: "00000000-0000-4000-8000-000000000001",
    }),
  });

  const res = await handleAnalyzeRequest(req, {
    authenticateFn: () => Promise.resolve({ ok: true, context: authCtx }),
    serviceClientFactory: () => mockServiceClient,
  });

  assert(res.status === 400, `Expected 400, got ${res.status}`);
  assert(lockEvents.length === 0, "Client lockToken must be rejected upfront");
});

Deno.test("POST /analyze blocks verification when requirements are unconfirmed and releases lock", async () => {
  const { authCtx, mockServiceClient, staleUpdates, locks } =
    createAnalyzeMocks({
      reqStatus: "proposed",
    });

  const req = new Request("http://localhost/functions/v1/analyze", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ applicationId: APP_ID }),
  });

  const res = await handleAnalyzeRequest(req, {
    authenticateFn: () => Promise.resolve({ ok: true, context: authCtx }),
    serviceClientFactory: () => mockServiceClient,
    todayIso: "2026-12-29",
  });

  assert(res.status === 422, `Expected 422, got ${res.status}`);
  const body = await res.json();
  assert(
    body.error.code === "UNCONFIRMED_REQUIREMENTS",
    "Expected UNCONFIRMED_REQUIREMENTS",
  );
  assert(
    staleUpdates.length === 0,
    "Blocked analysis must not invalidate prior valid runs",
  );
  assert(locks.size === 0, "Lock must be released cleanly on 422 failure");
});

Deno.test("POST /analyze reuses valid extractions, computes deterministic score, marks prior runs stale, and releases lock", async () => {
  const {
    authCtx,
    mockServiceClient,
    insertedRuns,
    staleUpdates,
    locks,
  } = createAnalyzeMocks({
    reqStatus: "confirmed",
  });

  const req = new Request("http://localhost/functions/v1/analyze", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ applicationId: APP_ID }),
  });

  const res = await handleAnalyzeRequest(req, {
    authenticateFn: () => Promise.resolve({ ok: true, context: authCtx }),
    serviceClientFactory: () => mockServiceClient,
    todayIso: "2026-12-29",
  });

  assert(res.status === 200, `Expected 200, got ${res.status}`);
  const body = await res.json();
  assert(body.reusedExtractions === 1, "Expected 1 reused extraction");
  assert(body.reprocessedDocuments === 0, "Expected 0 reprocessed docs");
  assert(body.overallReadiness === "ready", "Expected ready");
  assert(body.readinessScore.total === 85, "Expected 40+30+15 = 85");
  assert(body.invalidatedRunCount === 1, "Expected 1 prior run marked stale");
  assert(
    staleUpdates.length === 1 && staleUpdates[0].is_stale === true,
    "Successful /analyze must supersede previous non-stale runs",
  );
  assert(insertedRuns.length === 1, "Expected verification_runs insert");
  assert(locks.size === 0, "Lock must be released after success");
});

Deno.test("POST /analyze concurrent requests for same application allow one winner and return 409 ANALYSIS_IN_PROGRESS to loser", async () => {
  const sharedLocks = new Map<string, SimLockRow>();
  const sharedRuns: SimRunRow[] = [];
  let releaseFirstExtraction!: () => void;
  const extractionGate = new Promise<void>((resolve) => {
    releaseFirstExtraction = resolve;
  });
  let extractionStartedResolve!: () => void;
  const extractionStarted = new Promise<void>((resolve) => {
    extractionStartedResolve = resolve;
  });

  const mocks1 = createAnalyzeMocks({
    sharedLocks,
    sharedRuns,
    docs: [
      {
        id: DOC_1_ID,
        document_type: "unknown",
        processing_status: "uploaded",
        uploaded_at: "2026-12-29T00:00:00Z",
      },
    ],
    extractions: [],
  });
  const mocks2 = createAnalyzeMocks({
    sharedLocks,
    sharedRuns,
    docs: [
      {
        id: DOC_1_ID,
        document_type: "unknown",
        processing_status: "uploaded",
        uploaded_at: "2026-12-29T00:00:00Z",
      },
    ],
    extractions: [],
  });

  const req1Promise = handleAnalyzeRequest(
    new Request("http://localhost/functions/v1/analyze", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ applicationId: APP_ID }),
    }),
    {
      authenticateFn: () =>
        Promise.resolve({ ok: true, context: mocks1.authCtx }),
      serviceClientFactory: () => mocks1.mockServiceClient,
      todayIso: "2026-12-29",
      fetchFn: () =>
        Promise.resolve(
          new Response(new Uint8Array([37, 80, 68, 70, 45]), {
            status: 200,
            headers: {
              "Content-Length": "5",
              "Content-Type": "application/pdf",
            },
          }),
        ),
      gemini: {
        apiKey: "test-key",
        model: "gemini-3.5-flash-lite",
        fetchFn: async (input) => {
          const url = typeof input === "string" ? input : input.toString();
          if (url.includes("/upload/v1beta/files")) {
            return new Response(null, {
              status: 200,
              headers: {
                "x-goog-upload-url": "https://upload.local/session",
              },
            });
          }
          if (url.includes("upload.local")) {
            return Response.json({
              file: {
                uri: "https://files.local/f1",
                name: "files/f1",
                mimeType: "application/pdf",
              },
            });
          }
          if (url.includes(":generateContent")) {
            extractionStartedResolve();
            await extractionGate;
            return Response.json({
              candidates: [
                {
                  content: {
                    parts: [
                      {
                        text: JSON.stringify({
                          documentType: "passport",
                          confidence: 0.99,
                          qualityStatus: "ok",
                          qualityIssues: [],
                          extractedFields: {
                            applicantName: "Alex Rivera",
                            expiryDate: "2031-01-01",
                          },
                        }),
                      },
                    ],
                  },
                },
              ],
            });
          }
          return new Response(null, { status: 200 });
        },
      },
    },
  );

  await extractionStarted;

  const req2Res = await handleAnalyzeRequest(
    new Request("http://localhost/functions/v1/analyze", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ applicationId: APP_ID }),
    }),
    {
      authenticateFn: () =>
        Promise.resolve({ ok: true, context: mocks2.authCtx }),
      serviceClientFactory: () => mocks2.mockServiceClient,
      todayIso: "2026-12-29",
    },
  );

  assert(req2Res.status === 409, `Expected 409, got ${req2Res.status}`);
  const conflictBody = await req2Res.json();
  assert(
    conflictBody.error.code === "ANALYSIS_IN_PROGRESS",
    `Expected ANALYSIS_IN_PROGRESS, got ${conflictBody.error.code}`,
  );
  assert(
    mocks2.insertedRuns.length === 0,
    "Blocked concurrent request must not insert a competing verification run",
  );

  releaseFirstExtraction();
  const req1Res = await req1Promise;
  assert(req1Res.status === 200, `Expected 200, got ${req1Res.status}`);
  assert(mocks1.insertedRuns.length === 1, "Winner must create 1 run");
  assert(sharedLocks.size === 0, "Lock must be released after winner finishes");
});

Deno.test("POST /analyze allows two different applications to run simultaneously", async () => {
  const sharedLocks = new Map<string, SimLockRow>();
  const sharedRuns: SimRunRow[] = [];
  const mocksA = createAnalyzeMocks({
    ownedApps: [APP_ID, APP_2_ID],
    sharedLocks,
    sharedRuns,
  });
  const mocksB = createAnalyzeMocks({
    ownedApps: [APP_ID, APP_2_ID],
    sharedLocks,
    sharedRuns,
  });

  const [resA, resB] = await Promise.all([
    handleAnalyzeRequest(
      new Request("http://localhost/functions/v1/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ applicationId: APP_ID }),
      }),
      {
        authenticateFn: () =>
          Promise.resolve({ ok: true, context: mocksA.authCtx }),
        serviceClientFactory: () => mocksA.mockServiceClient,
        todayIso: "2026-12-29",
      },
    ),
    handleAnalyzeRequest(
      new Request("http://localhost/functions/v1/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ applicationId: APP_2_ID }),
      }),
      {
        authenticateFn: () =>
          Promise.resolve({ ok: true, context: mocksB.authCtx }),
        serviceClientFactory: () => mocksB.mockServiceClient,
        todayIso: "2026-12-29",
      },
    ),
  ]);

  assert(resA.status === 200 && resB.status === 200, "Both apps must succeed");
  assert(sharedLocks.size === 0, "Both locks must be released");
});

Deno.test("POST /analyze fences stale Worker A after Worker B reclaims expired lock", async () => {
  let clock = 1_700_000_000_000;
  const sharedLocks = new Map<string, SimLockRow>();
  const sharedRuns: SimRunRow[] = [];

  let releaseWorkerA!: () => void;
  const workerAGate = new Promise<void>((resolve) => {
    releaseWorkerA = resolve;
  });
  let workerAInGeminiResolve!: () => void;
  const workerAInGemini = new Promise<void>((resolve) => {
    workerAInGeminiResolve = resolve;
  });

  const mocksA = createAnalyzeMocks({
    sharedLocks,
    sharedRuns,
    nowMs: () => clock,
    docs: [
      {
        id: DOC_1_ID,
        document_type: "unknown",
        processing_status: "uploaded",
        uploaded_at: "2026-12-29T00:00:00Z",
      },
    ],
    extractions: [],
  });

  const mocksB = createAnalyzeMocks({
    sharedLocks,
    sharedRuns,
    nowMs: () => clock,
    docs: [
      {
        id: DOC_1_ID,
        document_type: "passport",
        processing_status: "extracted",
        uploaded_at: "2026-12-29T00:00:00Z",
      },
    ],
  });

  const workerAPromise = handleAnalyzeRequest(
    new Request("http://localhost/functions/v1/analyze", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ applicationId: APP_ID }),
    }),
    {
      authenticateFn: () =>
        Promise.resolve({ ok: true, context: mocksA.authCtx }),
      serviceClientFactory: () => mocksA.mockServiceClient,
      todayIso: "2026-12-29",
      fetchFn: () =>
        Promise.resolve(
          new Response(new Uint8Array([37, 80, 68, 70, 45]), {
            status: 200,
            headers: {
              "Content-Length": "5",
              "Content-Type": "application/pdf",
            },
          }),
        ),
      gemini: {
        apiKey: "test-key",
        model: "gemini-3.5-flash-lite",
        fetchFn: async (input) => {
          const url = typeof input === "string" ? input : input.toString();
          if (url.includes("/upload/v1beta/files")) {
            return new Response(null, {
              status: 200,
              headers: { "x-goog-upload-url": "https://upload.local/s" },
            });
          }
          if (url.includes("upload.local")) {
            return Response.json({
              file: {
                uri: "https://files.local/f1",
                name: "files/f1",
                mimeType: "application/pdf",
              },
            });
          }
          if (url.includes(":generateContent")) {
            workerAInGeminiResolve();
            await workerAGate;
            return Response.json({
              candidates: [
                {
                  content: {
                    parts: [
                      {
                        text: JSON.stringify({
                          documentType: "passport",
                          confidence: 0.9,
                          qualityStatus: "ok",
                          qualityIssues: [],
                          extractedFields: {
                            applicantName: "Alex Rivera",
                            expiryDate: "2031-01-01",
                          },
                        }),
                      },
                    ],
                  },
                },
              ],
            });
          }
          return new Response(null, { status: 200 });
        },
      },
    },
  );

  await workerAInGemini;

  // Worker A's 180s lease expires.
  clock += 181_000;

  // Worker B reclaims the lock and completes successfully.
  const resB = await handleAnalyzeRequest(
    new Request("http://localhost/functions/v1/analyze", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ applicationId: APP_ID }),
    }),
    {
      authenticateFn: () =>
        Promise.resolve({ ok: true, context: mocksB.authCtx }),
      serviceClientFactory: () => mocksB.mockServiceClient,
      todayIso: "2026-12-29",
    },
  );

  assert(resB.status === 200, `Worker B expected 200, got ${resB.status}`);
  assert(sharedRuns.length === 1, "Worker B must persist 1 run");
  assert(
    sharedRuns[0].is_stale === false,
    "Worker B's run must start active",
  );

  // Worker A wakes up late after losing both extraction/analysis ownership.
  releaseWorkerA();
  const resA = await workerAPromise;
  assert(
    resA.status === 409,
    `Stale Worker A expected 409, got ${resA.status}`,
  );
  const bodyA = await resA.json();
  assert(
    bodyA.error.code === "ANALYSIS_LOCK_LOST",
    `Expected ANALYSIS_LOCK_LOST, got ${bodyA.error.code}`,
  );
  assert(
    sharedRuns.length === 1 && sharedRuns[0].is_stale === false,
    "Stale Worker A must NOT persist or invalidate Worker B's run",
  );
  assert(sharedLocks.size === 0, "Lock released by Worker B stays clean");
});

Deno.test("POST /analyze returns retryable 409 EXTRACTION_IN_PROGRESS and releases lock (H1)", async () => {
  const {
    authCtx,
    mockServiceClient,
    insertedRuns,
    insertedFindings,
    staleUpdates,
    locks,
  } = createAnalyzeMocks({
    docs: [
      {
        id: DOC_1_ID,
        document_type: "unknown",
        processing_status: "processing",
        uploaded_at: "2026-12-29T00:00:00Z",
      },
    ],
    extractions: [],
  });

  const req = new Request("http://localhost/functions/v1/analyze", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ applicationId: APP_ID }),
  });

  const res = await handleAnalyzeRequest(req, {
    authenticateFn: () => Promise.resolve({ ok: true, context: authCtx }),
    serviceClientFactory: () => mockServiceClient,
    todayIso: "2026-12-29",
  });

  assert(res.status === 409, `Expected 409, got ${res.status}`);
  const body = await res.json();
  assert(
    body.error.code === "EXTRACTION_IN_PROGRESS",
    `Expected EXTRACTION_IN_PROGRESS, got ${body.error.code}`,
  );
  assert(
    insertedRuns.length === 0 && insertedFindings.length === 0,
    "Must not persist verification run or false findings while extraction is in progress",
  );
  assert(
    staleUpdates.length === 0,
    "Transient 409 must not invalidate prior valid runs",
  );
  assert(locks.size === 0, "Application lock must be released on 409 error");
});

Deno.test("POST /analyze failed persistence releases lock and does not invalidate prior valid run (M2)", async () => {
  const {
    authCtx,
    mockServiceClient,
    staleUpdates,
    locks,
  } = createAnalyzeMocks({
    failFindingsInsert: true,
  });

  const req = new Request("http://localhost/functions/v1/analyze", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ applicationId: APP_ID }),
  });

  const res = await handleAnalyzeRequest(req, {
    authenticateFn: () => Promise.resolve({ ok: true, context: authCtx }),
    serviceClientFactory: () => mockServiceClient,
    todayIso: "2026-12-29",
  });

  assert(res.status === 502, `Expected 502, got ${res.status}`);
  assert(
    staleUpdates.length === 0,
    "Previous valid run must remain current when fenced persistence fails",
  );
  assert(locks.size === 0, "Application lock must be released on failure");
});

Deno.test("POST /analyze validates documentIds: allows complete list and rejects partial, empty, or cross-application lists (M3)", async () => {
  const twoDocs = [
    {
      id: DOC_1_ID,
      document_type: "passport",
      processing_status: "extracted",
      uploaded_at: "2026-12-10T00:00:00Z",
    },
    {
      id: DOC_2_ID,
      document_type: "national_id",
      processing_status: "extracted",
      uploaded_at: "2026-12-11T00:00:00Z",
    },
  ];
  const twoExtractions = [
    {
      document_id: DOC_1_ID,
      extraction_status: "succeeded",
      extracted_data: {
        qualityStatus: "ok",
        qualityIssues: [],
        fields: { applicantName: "Alex Rivera", expiryDate: "2031-01-01" },
      },
    },
    {
      document_id: DOC_2_ID,
      extraction_status: "succeeded",
      extracted_data: {
        qualityStatus: "ok",
        qualityIssues: [],
        fields: { applicantName: "Alex Rivera", expiryDate: "2031-01-01" },
      },
    },
  ];

  // 1. Complete list -> 200
  {
    const { authCtx, mockServiceClient } = createAnalyzeMocks({
      docs: twoDocs,
      extractions: twoExtractions,
    });
    const res = await handleAnalyzeRequest(
      new Request("http://localhost/functions/v1/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          applicationId: APP_ID,
          documentIds: [DOC_2_ID, DOC_1_ID],
        }),
      }),
      {
        authenticateFn: () => Promise.resolve({ ok: true, context: authCtx }),
        serviceClientFactory: () => mockServiceClient,
        todayIso: "2026-12-29",
      },
    );
    assert(
      res.status === 200,
      `Expected 200 for complete list, got ${res.status}`,
    );
    const body = await res.json();
    assert(body.readinessScore.total === 100, "Expected 100/100 full score");
  }

  // 2. Partial list -> 400
  {
    const { authCtx, mockServiceClient, insertedRuns, locks } =
      createAnalyzeMocks({
        docs: twoDocs,
        extractions: twoExtractions,
      });
    const res = await handleAnalyzeRequest(
      new Request("http://localhost/functions/v1/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          applicationId: APP_ID,
          documentIds: [DOC_1_ID],
        }),
      }),
      {
        authenticateFn: () => Promise.resolve({ ok: true, context: authCtx }),
        serviceClientFactory: () => mockServiceClient,
        todayIso: "2026-12-29",
      },
    );
    assert(
      res.status === 400,
      `Expected 400 for partial list, got ${res.status}`,
    );
    const body = await res.json();
    assert(
      body.error.code === "PARTIAL_ANALYSIS_NOT_SUPPORTED",
      "Expected PARTIAL_ANALYSIS_NOT_SUPPORTED",
    );
    assert(insertedRuns.length === 0, "Partial list must not persist a run");
    assert(locks.size === 0, "Lock must be released on 400");
  }

  // 3. Empty list -> 400
  {
    const { authCtx, mockServiceClient, insertedRuns } = createAnalyzeMocks({
      docs: twoDocs,
      extractions: twoExtractions,
    });
    const res = await handleAnalyzeRequest(
      new Request("http://localhost/functions/v1/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          applicationId: APP_ID,
          documentIds: [],
        }),
      }),
      {
        authenticateFn: () => Promise.resolve({ ok: true, context: authCtx }),
        serviceClientFactory: () => mockServiceClient,
        todayIso: "2026-12-29",
      },
    );
    assert(
      res.status === 400,
      `Expected 400 for empty list, got ${res.status}`,
    );
    const body = await res.json();
    assert(
      body.error.code === "INVALID_DOCUMENT_IDS",
      "Expected INVALID_DOCUMENT_IDS",
    );
    assert(insertedRuns.length === 0, "Empty list must not persist a run");
  }

  // 4. Cross-application list -> 400
  {
    const { authCtx, mockServiceClient, insertedRuns, locks } =
      createAnalyzeMocks({
        docs: twoDocs,
        extractions: twoExtractions,
      });
    const res = await handleAnalyzeRequest(
      new Request("http://localhost/functions/v1/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          applicationId: APP_ID,
          documentIds: [DOC_1_ID, OTHER_APP_DOC_ID],
        }),
      }),
      {
        authenticateFn: () => Promise.resolve({ ok: true, context: authCtx }),
        serviceClientFactory: () => mockServiceClient,
        todayIso: "2026-12-29",
      },
    );
    assert(
      res.status === 400,
      `Expected 400 for cross-app doc list, got ${res.status}`,
    );
    const body = await res.json();
    assert(
      body.error.code === "INVALID_DOCUMENT_IDS",
      "Expected INVALID_DOCUMENT_IDS",
    );
    assert(insertedRuns.length === 0, "Cross-app list must not persist a run");
    assert(locks.size === 0, "Lock must be released on 400");
  }
});

Deno.test("POST /analyze ignores starter_unverified templates while preserving confirmed and verified_official rules", async () => {
  const starterTranscriptTemplate = {
    id: "tpl-starter-transcript",
    code: "academic_transcript",
    title: "Starter Transcript",
    required_document_type: "academic_transcript",
    is_mandatory: true,
    accepted_formats: ["application/pdf"],
    provenance_status: "starter_unverified",
    official_source_url: null,
    source_verified_at: null,
    validation_rules: { mustBeUnexpired: false, requireNameMatch: true },
  };

  // Case A: User has 1 confirmed passport + starter_unverified transcript template -> starter does NOT trigger missing_document
  {
    const { authCtx, mockServiceClient } = createAnalyzeMocks({
      reqStatus: "confirmed",
      systemTemplates: [starterTranscriptTemplate],
    });
    const res = await handleAnalyzeRequest(
      new Request("http://localhost/functions/v1/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ applicationId: APP_ID }),
      }),
      {
        authenticateFn: () => Promise.resolve({ ok: true, context: authCtx }),
        serviceClientFactory: () => mockServiceClient,
        todayIso: "2026-12-29",
      },
    );
    assert(res.status === 200, `Expected 200, got ${res.status}`);
    const body = await res.json();
    assert(
      body.overallReadiness === "ready",
      `Expected ready when only unverified starter template is missing, got ${body.overallReadiness}`,
    );
    assert(
      body.findings.length === 0,
      "starter_unverified template must not generate missing_document findings",
    );
  }

  // Case B: User has unconfirmed proposed req + starter_unverified template -> fails closed (422)
  {
    const { authCtx, mockServiceClient } = createAnalyzeMocks({
      reqStatus: "proposed",
      systemTemplates: [starterTranscriptTemplate],
    });
    const res = await handleAnalyzeRequest(
      new Request("http://localhost/functions/v1/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ applicationId: APP_ID }),
      }),
      {
        authenticateFn: () => Promise.resolve({ ok: true, context: authCtx }),
        serviceClientFactory: () => mockServiceClient,
        todayIso: "2026-12-29",
      },
    );
    assert(
      res.status === 422,
      `Expected 422 when only starter_unverified + proposed exist, got ${res.status}`,
    );
  }

  // Case C: verified_official system template IS enforced alongside user-confirmed requirement
  {
    const verifiedOfficialTemplate = {
      id: "tpl-official-transcript",
      code: "official_transcript",
      title: "Verified Official Transcript",
      required_document_type: "academic_transcript",
      is_mandatory: true,
      accepted_formats: ["application/pdf"],
      provenance_status: "verified_official",
      official_source_url: "https://registrar.example.edu/transcript-policy",
      source_verified_at: "2026-12-29T00:00:00Z",
      validation_rules: { mustBeUnexpired: false, requireNameMatch: true },
    };
    const { authCtx, mockServiceClient } = createAnalyzeMocks({
      reqStatus: "confirmed",
      systemTemplates: [verifiedOfficialTemplate],
    });
    const res = await handleAnalyzeRequest(
      new Request("http://localhost/functions/v1/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ applicationId: APP_ID }),
      }),
      {
        authenticateFn: () => Promise.resolve({ ok: true, context: authCtx }),
        serviceClientFactory: () => mockServiceClient,
        todayIso: "2026-12-29",
      },
    );
    assert(res.status === 200, `Expected 200, got ${res.status}`);
    const body = await res.json();
    assert(
      body.overallReadiness === "incomplete",
      "verified_official missing mandatory doc must still mark incomplete",
    );
    assert(
      body.findings.some((
        f: { findingType: string; requirementTemplateId: string | null },
      ) =>
        f.findingType === "missing_document" &&
        f.requirementTemplateId === "tpl-official-transcript"
      ),
      "Expected missing_document linked to verified_official template",
    );
  }
});

Deno.test("BH-02: POST /analyze charges once per request and returns 429 before lock or Gemini", async () => {
  const mocks = createAnalyzeMocks({
    docs: [
      {
        id: DOC_1_ID,
        document_type: "passport",
        processing_status: "extracted",
        uploaded_at: "2026-12-10T00:00:00Z",
      },
      {
        id: DOC_2_ID,
        document_type: "bank_statement",
        processing_status: "extracted",
        uploaded_at: "2026-12-10T00:00:00Z",
      },
    ],
  });
  let rateLimitCalls = 0;
  const wrappedServiceClient = {
    rpc: (fnName: string, args?: Record<string, unknown>) => {
      if (fnName === "consume_gemini_rate_limits") {
        rateLimitCalls++;
      }
      return mocks.mockServiceClient.rpc(fnName, args);
    },
  } as unknown as SupabaseClient;

  const okRes = await handleAnalyzeRequest(
    new Request("http://localhost/functions/v1/analyze", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ applicationId: APP_ID }),
    }),
    {
      authenticateFn: () =>
        Promise.resolve({ ok: true, context: mocks.authCtx }),
      serviceClientFactory: () => wrappedServiceClient,
      todayIso: "2026-12-29",
    },
  );
  assert(okRes.status === 200, `Expected 200, got ${okRes.status}`);
  assert(
    rateLimitCalls === 1,
    `Expected exactly 1 rate-limit charge for multi-doc /analyze, got ${rateLimitCalls}`,
  );

  let lockCalled = false;
  const deniedClient = {
    rpc: (fnName: string) => {
      if (fnName === "consume_gemini_rate_limits") {
        return Promise.resolve({
          data: [{
            allowed: false,
            blocked_bucket: "gemini_extract",
            current_count: 10,
            retry_after_seconds: 31,
          }],
          error: null,
        });
      }
      lockCalled = true;
      return Promise.resolve({ data: null, error: { message: "unexpected" } });
    },
  } as unknown as SupabaseClient;

  const blockedRes = await handleAnalyzeRequest(
    new Request("http://localhost/functions/v1/analyze", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ applicationId: APP_ID }),
    }),
    {
      authenticateFn: () =>
        Promise.resolve({ ok: true, context: mocks.authCtx }),
      serviceClientFactory: () => deniedClient,
    },
  );
  assert(
    blockedRes.status === 429 && !lockCalled,
    `Expected 429 before acquiring analysis lock, got ${blockedRes.status}`,
  );
  assert(
    blockedRes.headers.get("Retry-After") === "31",
    "Expected Retry-After: 31",
  );
});

Deno.test("BH-05: 3-document analysis returns 202 partial continuation without invalidating prior run, then resumes cleanly to 200", async () => {
  const DOC_3_ID = "99999999-9999-4999-8999-999999999999";
  const docs = [
    {
      id: DOC_1_ID,
      application_id: APP_ID,
      user_id: USER_ID,
      original_filename: "passport.pdf",
      storage_path: `${USER_ID}/${APP_ID}/passport.pdf`,
      mime_type: "application/pdf",
      file_size: 4,
      document_type: "unknown",
      processing_status: "uploaded",
      uploaded_at: "2026-12-29T00:00:00Z",
      processing_started_at: null as string | null,
    },
    {
      id: DOC_2_ID,
      application_id: APP_ID,
      user_id: USER_ID,
      original_filename: "bank.pdf",
      storage_path: `${USER_ID}/${APP_ID}/bank.pdf`,
      mime_type: "application/pdf",
      file_size: 4,
      document_type: "unknown",
      processing_status: "uploaded",
      uploaded_at: "2026-12-29T00:00:01Z",
      processing_started_at: null as string | null,
    },
    {
      id: DOC_3_ID,
      application_id: APP_ID,
      user_id: USER_ID,
      original_filename: "transcript.pdf",
      storage_path: `${USER_ID}/${APP_ID}/transcript.pdf`,
      mime_type: "application/pdf",
      file_size: 4,
      document_type: "unknown",
      processing_status: "uploaded",
      uploaded_at: "2026-12-29T00:00:02Z",
      processing_started_at: null as string | null,
    },
  ];
  const extractions: Array<Record<string, unknown>> = [];
  const runs: Array<{ id: string; application_id: string; is_stale: boolean }> =
    [{
      id: "prior-valid-run",
      application_id: APP_ID,
      is_stale: false,
    }];
  let activeAppLock: string | null = null;
  const docTokens = new Map<string, string>();
  let geminiCalls = 0;

  const userSupabase = {
    storage: {
      from: () => ({
        createSignedUrl: () =>
          Promise.resolve({
            data: { signedUrl: "https://storage.local/signed" },
            error: null,
          }),
      }),
    },
    from: (table: string) => {
      if (table === "applications") {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                maybeSingle: () =>
                  Promise.resolve({
                    data: { id: APP_ID, application_type_id: "type-1" },
                    error: null,
                  }),
              }),
            }),
          }),
        };
      }
      if (table === "application_requirements") {
        return {
          select: () => ({
            eq: () => ({
              eq: () =>
                Promise.resolve({
                  data: [{
                    id: "req-1",
                    code: "valid_passport",
                    title: "Valid Passport",
                    required_document_type: "passport",
                    is_mandatory: true,
                    accepted_formats: ["application/pdf"],
                    validation_rules: { mustBeUnexpired: true },
                    status: "confirmed",
                  }],
                  error: null,
                }),
            }),
          }),
        };
      }
      if (table === "requirement_templates") {
        return {
          select: () => ({
            eq: () => ({
              eq: () => Promise.resolve({ data: [], error: null }),
            }),
          }),
        };
      }
      if (table === "documents") {
        return {
          select: () => ({
            eq: (_c: string, v: string) => ({
              eq: () => ({
                order: () => Promise.resolve({ data: docs, error: null }),
                maybeSingle: () =>
                  Promise.resolve({
                    data: docs.find((d) => d.id === v) ?? null,
                    error: null,
                  }),
              }),
            }),
          }),
        };
      }
      if (table === "extraction_results") {
        return {
          select: () => ({
            in: () => ({
              order: () => Promise.resolve({ data: extractions, error: null }),
            }),
          }),
        };
      }
      throw new Error(`Unexpected table ${table}`);
    },
  } as unknown as SupabaseClient;

  const serviceClient = {
    rpc: (fnName: string, args: Record<string, unknown>) => {
      if (fnName === "consume_gemini_rate_limits") {
        return Promise.resolve({
          data: [{
            allowed: true,
            blocked_bucket: null,
            current_count: 1,
            retry_after_seconds: 0,
          }],
          error: null,
        });
      }
      if (fnName === "acquire_application_analysis_lock") {
        if (activeAppLock !== null) {
          return Promise.resolve({
            data: [{ acquired: false, expires_at: new Date().toISOString() }],
            error: null,
          });
        }
        activeAppLock = String(args.p_lock_token);
        return Promise.resolve({
          data: [{ acquired: true, expires_at: new Date().toISOString() }],
          error: null,
        });
      }
      if (fnName === "renew_application_analysis_lock") {
        return Promise.resolve({
          data: [{
            valid: activeAppLock === String(args.p_lock_token),
            lock_generation: 1,
            expires_at: new Date().toISOString(),
          }],
          error: null,
        });
      }
      if (fnName === "release_application_analysis_lock") {
        if (activeAppLock === String(args.p_lock_token)) {
          activeAppLock = null;
          return Promise.resolve({ data: true, error: null });
        }
        return Promise.resolve({ data: false, error: null });
      }
      if (fnName === "claim_document_extraction_lock") {
        const doc = docs.find((d) => d.id === String(args.p_document_id));
        if (!doc || doc.processing_status === "deleting") {
          return Promise.resolve({
            data: [{ claimed: false, processing_generation: 1 }],
            error: null,
          });
        }
        doc.processing_status = "processing";
        doc.processing_started_at = new Date().toISOString();
        docTokens.set(doc.id, String(args.p_processing_token));
        return Promise.resolve({
          data: [{ claimed: true, processing_generation: 1 }],
          error: null,
        });
      }
      if (fnName === "renew_document_extraction_lock") {
        const docId = String(args.p_document_id);
        return Promise.resolve({
          data: docTokens.get(docId) === String(args.p_processing_token),
          error: null,
        });
      }
      if (fnName === "complete_document_extraction_fenced") {
        const doc = docs.find((d) => d.id === String(args.p_document_id))!;
        doc.document_type = String(args.p_document_type);
        doc.processing_status = String(args.p_next_status);
        doc.processing_started_at = null;
        docTokens.delete(doc.id);
        extractions.push({
          document_id: doc.id,
          extraction_status: "succeeded",
          extracted_data: args.p_extracted_data,
          created_at: new Date().toISOString(),
        });
        return Promise.resolve({
          data: [{ extraction_result_id: `ext-${doc.id}` }],
          error: null,
        });
      }
      if (fnName === "persist_fenced_verification_run") {
        if (activeAppLock !== String(args.p_lock_token)) {
          return Promise.resolve({
            data: null,
            error: { message: "STALE_ANALYSIS_LOCK", code: "40001" },
          });
        }
        let invalidated = 0;
        for (const r of runs) {
          if (!r.is_stale) {
            r.is_stale = true;
            invalidated++;
          }
        }
        const id = `run-${runs.length + 1}`;
        runs.push({ id, application_id: APP_ID, is_stale: false });
        return Promise.resolve({
          data: [{
            verification_run_id: id,
            invalidated_run_count: invalidated,
            findings: [],
          }],
          error: null,
        });
      }
      return Promise.resolve({ data: null, error: { message: "unknown" } });
    },
  } as unknown as SupabaseClient;

  const mockFetch: typeof fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input.toString();
    if (url === "https://storage.local/signed") {
      return new Response(new Uint8Array([37, 80, 68, 70, 45]), {
        status: 200,
        headers: { "Content-Length": "5", "Content-Type": "application/pdf" },
      });
    }
    if (url.endsWith("/upload/v1beta/files")) {
      return new Response(null, {
        status: 200,
        headers: { "x-goog-upload-url": "https://upload.local/sess" },
      });
    }
    if (url === "https://upload.local/sess") {
      if (init?.body instanceof ReadableStream) {
        await new Response(init.body).arrayBuffer();
      }
      return Response.json({
        file: {
          uri: "https://generativelanguage.googleapis.com/v1beta/files/f1",
          name: "files/f1",
          mimeType: "application/pdf",
        },
      });
    }
    if (url.includes(":generateContent")) {
      geminiCalls++;
      return Response.json({
        candidates: [{
          content: {
            parts: [{
              text: JSON.stringify({
                documentType: "passport",
                confidence: 0.99,
                qualityStatus: "ok",
                qualityIssues: [],
                extractedFields: {
                  applicantName: "Alex Rivera",
                  expiryDate: "2032-01-01",
                },
              }),
            }],
          },
        }],
      });
    }
    return new Response(null, { status: 200 });
  };

  const authCtx: AuthenticatedContext = {
    user: { id: USER_ID } as User,
    userId: USER_ID,
    supabase: userSupabase,
    accessToken: "jwt",
  };

  // Run 1: processes docs 1 & 2, returns 202 before doc 3, preserves prior valid run & releases lock.
  const res1 = await handleAnalyzeRequest(
    new Request("http://localhost/functions/v1/analyze", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ applicationId: APP_ID }),
    }),
    {
      authenticateFn: () => Promise.resolve({ ok: true, context: authCtx }),
      serviceClientFactory: () => serviceClient,
      fetchFn: mockFetch,
      gemini: {
        fetchFn: mockFetch,
        apiKey: "test-key",
        model: "gemini-3.5-flash-lite",
      },
      todayIso: "2026-12-30",
    },
  );
  assert(res1.status === 202, `Expected 202 continuation, got ${res1.status}`);
  const body1 = await res1.json();
  assert(
    body1.code === "ANALYSIS_CONTINUATION_REQUIRED" &&
      body1.retryable === true &&
      body1.processedCount === 2 &&
      body1.remainingDocumentCount === 1 &&
      body1.remainingDocumentIds[0] === DOC_3_ID,
    `Unexpected 202 payload: ${JSON.stringify(body1)}`,
  );
  const getRuns = () => runs;
  const runSnapshot1 = getRuns();
  assert(
    runSnapshot1.length === 1 && runSnapshot1[0].is_stale === false,
    "Prior valid run MUST stay current when partial continuation returns 202",
  );
  assert(activeAppLock === null, "Application lock must be released on 202");

  // Run 2 (resume): reuses docs 1 & 2, extracts only doc 3, commits full verification run.
  const res2 = await handleAnalyzeRequest(
    new Request("http://localhost/functions/v1/analyze", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ applicationId: APP_ID }),
    }),
    {
      authenticateFn: () => Promise.resolve({ ok: true, context: authCtx }),
      serviceClientFactory: () => serviceClient,
      fetchFn: mockFetch,
      gemini: {
        fetchFn: mockFetch,
        apiKey: "test-key",
        model: "gemini-3.5-flash-lite",
      },
      todayIso: "2026-12-30",
    },
  );
  assert(res2.status === 200, `Expected 200 on resume, got ${res2.status}`);
  const body2 = await res2.json();
  const runSnapshot2 = getRuns();
  assert(
    body2.reusedExtractions === 2 &&
      body2.reprocessedDocuments === 1 &&
      geminiCalls === 3 &&
      runSnapshot2.length === 2 &&
      runSnapshot2[0].is_stale === true &&
      runSnapshot2[1].is_stale === false,
    "Resume must reuse completed docs and commit full run once all docs finish",
  );

  // Run 3 (already-extracted 3-doc app): completes immediately without Gemini calls.
  const res3 = await handleAnalyzeRequest(
    new Request("http://localhost/functions/v1/analyze", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ applicationId: APP_ID }),
    }),
    {
      authenticateFn: () => Promise.resolve({ ok: true, context: authCtx }),
      serviceClientFactory: () => serviceClient,
      fetchFn: mockFetch,
      todayIso: "2026-12-30",
    },
  );
  assert(res3.status === 200, `Expected 200 reuse-all, got ${res3.status}`);
  const body3 = await res3.json();
  assert(
    body3.reusedExtractions === 3 &&
      body3.reprocessedDocuments === 0 &&
      geminiCalls === 3,
    "Already-extracted multi-doc app must finish in a single request",
  );
});

Deno.test("BH-05: insufficient remaining execution budget stops cleanly with 202 before starting extraction", async () => {
  let fakeNow = 1_000_000;
  let docLockClaimed = false;
  const mocks = createAnalyzeMocks({
    docs: [{
      id: DOC_1_ID,
      document_type: "unknown",
      processing_status: "uploaded",
      uploaded_at: "2026-12-29T00:00:00Z",
    }],
    extractions: [],
  });
  const wrappedClient = {
    rpc: (fnName: string, args?: Record<string, unknown>) => {
      if (fnName === "claim_document_extraction_lock") {
        docLockClaimed = true;
      }
      return mocks.mockServiceClient.rpc(fnName, args);
    },
  } as unknown as SupabaseClient;

  const res = await handleAnalyzeRequest(
    new Request("http://localhost/functions/v1/analyze", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ applicationId: APP_ID }),
    }),
    {
      authenticateFn: () =>
        Promise.resolve({ ok: true, context: mocks.authCtx }),
      serviceClientFactory: () => wrappedClient,
      executionBudgetMs: 30_000,
      minExtractionBudgetMs: 35_000,
      nowMs: () => fakeNow,
    },
  );

  assert(
    res.status === 202 && !docLockClaimed,
    `Expected 202 without claiming doc lock, got ${res.status}`,
  );
  assert(
    mocks.insertedRuns.length === 0,
    "Must not commit partial verification run when execution budget is exhausted",
  );
  fakeNow += 1;
});
