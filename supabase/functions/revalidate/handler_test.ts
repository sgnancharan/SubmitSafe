import type { SupabaseClient, User } from "@supabase/supabase-js";
import type { AuthenticatedContext } from "../_shared/auth.ts";
import { handleRevalidateRequest } from "./handler.ts";

function assert(condition: boolean, message: string): asserts condition {
  if (!condition) {
    throw new Error(message);
  }
}

const APP_ID = "22222222-2222-4222-8222-222222222222";
const USER_ID = "33333333-3333-4333-8333-333333333333";

function createRevalidateMocks(options?: {
  ownedApp?: boolean;
  processingStatus?: string;
  preLocked?: boolean;
  failFindingsInsert?: boolean;
  expireLockBeforePersist?: boolean;
  systemTemplates?: Array<Record<string, unknown>>;
}) {
  let staleUpdateCalled = false;
  let deletedAnyRun = false;
  let lockCalls = 0;

  const locks = new Map<
    string,
    {
      user_id: string;
      lock_token: string;
      lock_generation: number;
      expires_at_ms: number;
    }
  >();
  if (options?.preLocked) {
    locks.set(APP_ID, {
      user_id: USER_ID,
      lock_token: "active-other-op-token",
      lock_generation: 1,
      expires_at_ms: Date.now() + 120_000,
    });
  }

  const ownedApp = options?.ownedApp ?? true;
  const processingStatus = options?.processingStatus ?? "extracted";

  const mockSupabase = {
    from: (table: string) => {
      if (table === "applications") {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                maybeSingle: () =>
                  Promise.resolve({
                    data: ownedApp
                      ? { id: APP_ID, application_type_id: "type-1" }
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
                      status: "confirmed",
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
                  data: options?.systemTemplates ?? [],
                  error: null,
                }),
            }),
          }),
        };
      }
      if (table === "documents") {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                order: () =>
                  Promise.resolve({
                    data: [
                      {
                        id: "doc-new",
                        document_type: "passport",
                        processing_status: processingStatus,
                        uploaded_at: "2026-12-20T00:00:00Z",
                      },
                    ],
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
              order: () =>
                Promise.resolve({
                  data: processingStatus === "extracted"
                    ? [
                      {
                        document_id: "doc-new",
                        extraction_status: "succeeded",
                        extracted_data: {
                          qualityStatus: "ok",
                          qualityIssues: [],
                          fields: {
                            applicantName: "Alex Rivera",
                            expiryDate: options?.failFindingsInsert
                              ? "2020-01-01"
                              : "2032-01-01",
                          },
                        },
                      },
                    ]
                    : [],
                  error: null,
                }),
            }),
          }),
        };
      }
      throw new Error(`Unexpected table ${table}`);
    },
  } as unknown as SupabaseClient;

  const mockServiceClient = {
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
      lockCalls++;
      const appId = String(args.p_application_id ?? "");
      const userId = String(args.p_user_id ?? "");
      const lockToken = String(args.p_lock_token ?? "");
      const now = Date.now();

      if (fnName === "acquire_application_analysis_lock") {
        const existing = locks.get(appId);
        if (!existing || existing.expires_at_ms <= now) {
          const expiresAtMs = now + 180_000;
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
        if (options?.expireLockBeforePersist) {
          locks.set(appId, {
            user_id: userId,
            lock_token: "newer-worker-token",
            lock_generation: 2,
            expires_at_ms: now + 180_000,
          });
          return Promise.resolve({
            data: [{ valid: false, lock_generation: null, expires_at: null }],
            error: null,
          });
        }

        const existing = locks.get(appId);
        if (
          existing &&
          existing.user_id === userId &&
          existing.lock_token === lockToken &&
          existing.expires_at_ms > now
        ) {
          existing.expires_at_ms = now + 180_000;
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
        const existing = locks.get(appId);
        if (
          !existing ||
          existing.user_id !== userId ||
          existing.lock_token !== lockToken ||
          existing.expires_at_ms <= now
        ) {
          return Promise.resolve({
            data: null,
            error: { message: "STALE_ANALYSIS_LOCK", code: "40001" },
          });
        }
        if (options?.failFindingsInsert) {
          return Promise.resolve({
            data: null,
            error: { message: "findings write error" },
          });
        }
        if (args.p_invalidate_previous === true) {
          staleUpdateCalled = true;
        }
        return Promise.resolve({
          data: [
            {
              verification_run_id: "run-2",
              invalidated_run_count: 1,
              findings: [],
            },
          ],
          error: null,
        });
      }

      if (fnName === "release_application_analysis_lock") {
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

      return Promise.resolve({ data: null, error: { message: "bad rpc" } });
    },
    from: () => {
      deletedAnyRun = true;
      return {};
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
    locks,
    wasStaleCalled: () => staleUpdateCalled,
    wasAnyRunDeleted: () => deletedAnyRun,
    getLockCalls: () => lockCalls,
  };
}

Deno.test("POST /revalidate marks prior runs stale while preserving history, reuses extractions, and releases lock", async () => {
  const mocks = createRevalidateMocks();

  const req = new Request("http://localhost/functions/v1/revalidate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      applicationId: APP_ID,
      invalidationReason: "document_replaced",
    }),
  });

  const res = await handleRevalidateRequest(req, {
    authenticateFn: () => Promise.resolve({ ok: true, context: mocks.authCtx }),
    serviceClientFactory: () => mocks.mockServiceClient,
    todayIso: "2026-12-29",
  });

  assert(res.status === 200, `Expected 200, got ${res.status}`);
  const body = await res.json();
  assert(
    mocks.wasStaleCalled(),
    "Expected prior runs to be marked is_stale=true",
  );
  assert(
    !mocks.wasAnyRunDeleted(),
    "Historical verification runs must never be deleted",
  );
  assert(body.invalidatedRunCount === 1, "Expected 1 invalidated prior run");
  assert(body.verificationRunId === "run-2", "Expected new run ID");
  assert(mocks.locks.size === 0, "Lock must be released on completion");
});

Deno.test("POST /revalidate rejects concurrent lock holder with 409 ANALYSIS_IN_PROGRESS", async () => {
  const mocks = createRevalidateMocks({ preLocked: true });

  const req = new Request("http://localhost/functions/v1/revalidate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      applicationId: APP_ID,
      invalidationReason: "manual",
    }),
  });

  const res = await handleRevalidateRequest(req, {
    authenticateFn: () => Promise.resolve({ ok: true, context: mocks.authCtx }),
    serviceClientFactory: () => mocks.mockServiceClient,
    todayIso: "2026-12-29",
  });

  assert(res.status === 409, `Expected 409, got ${res.status}`);
  const body = await res.json();
  assert(
    body.error.code === "ANALYSIS_IN_PROGRESS",
    "Expected ANALYSIS_IN_PROGRESS",
  );
  assert(!mocks.wasStaleCalled(), "Must not invalidate runs when locked");
  assert(mocks.locks.size === 1, "Active lock owned by other op must remain");
});

Deno.test("POST /revalidate aborts with 409 ANALYSIS_LOCK_LOST without invalidating or releasing newer lock", async () => {
  const mocks = createRevalidateMocks({ expireLockBeforePersist: true });

  const req = new Request("http://localhost/functions/v1/revalidate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      applicationId: APP_ID,
      invalidationReason: "manual",
    }),
  });

  const res = await handleRevalidateRequest(req, {
    authenticateFn: () => Promise.resolve({ ok: true, context: mocks.authCtx }),
    serviceClientFactory: () => mocks.mockServiceClient,
    todayIso: "2026-12-29",
  });

  assert(res.status === 409, `Expected 409, got ${res.status}`);
  const body = await res.json();
  assert(
    body.error.code === "ANALYSIS_LOCK_LOST",
    `Expected ANALYSIS_LOCK_LOST, got ${body.error.code}`,
  );
  assert(!mocks.wasStaleCalled(), "Stale worker must not invalidate runs");
  assert(
    mocks.locks.get(APP_ID)?.lock_token === "newer-worker-token",
    "Stale worker must not release newer worker's lock",
  );
});

Deno.test("POST /revalidate releases lock and preserves prior valid run on failure", async () => {
  const mocks = createRevalidateMocks({ failFindingsInsert: true });

  const req = new Request("http://localhost/functions/v1/revalidate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      applicationId: APP_ID,
      invalidationReason: "manual",
    }),
  });

  const res = await handleRevalidateRequest(req, {
    authenticateFn: () => Promise.resolve({ ok: true, context: mocks.authCtx }),
    serviceClientFactory: () => mocks.mockServiceClient,
    todayIso: "2026-12-29",
  });

  assert(res.status === 502, `Expected 502, got ${res.status}`);
  assert(
    !mocks.wasStaleCalled(),
    "Previous valid run must remain current when revalidation fails",
  );
  assert(mocks.locks.size === 0, "Lock must be released cleanly on failure");
});

Deno.test("POST /revalidate returns retryable 409 EXTRACTION_IN_PROGRESS without invalidating prior runs (H1)", async () => {
  const mocks = createRevalidateMocks({ processingStatus: "processing" });

  const req = new Request("http://localhost/functions/v1/revalidate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      applicationId: APP_ID,
      invalidationReason: "manual",
    }),
  });

  const res = await handleRevalidateRequest(req, {
    authenticateFn: () => Promise.resolve({ ok: true, context: mocks.authCtx }),
    serviceClientFactory: () => mocks.mockServiceClient,
    todayIso: "2026-12-29",
  });

  assert(res.status === 409, `Expected 409, got ${res.status}`);
  const body = await res.json();
  assert(
    body.error.code === "EXTRACTION_IN_PROGRESS",
    "Expected EXTRACTION_IN_PROGRESS",
  );
  assert(!mocks.wasStaleCalled(), "Must not invalidate runs on 409");
  assert(mocks.locks.size === 0, "Lock must be released cleanly on 409");
});

Deno.test("POST /revalidate rejects unauthenticated and cross-user attempts before lock RPC", async () => {
  const unauthRes = await handleRevalidateRequest(
    new Request("http://localhost/functions/v1/revalidate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ applicationId: APP_ID }),
    }),
  );
  assert(unauthRes.status === 401, `Expected 401, got ${unauthRes.status}`);

  const mocks = createRevalidateMocks({ ownedApp: false });
  const crossUserRes = await handleRevalidateRequest(
    new Request("http://localhost/functions/v1/revalidate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ applicationId: APP_ID }),
    }),
    {
      authenticateFn: () =>
        Promise.resolve({ ok: true, context: mocks.authCtx }),
      serviceClientFactory: () => mocks.mockServiceClient,
    },
  );
  assert(
    crossUserRes.status === 404,
    `Expected 404, got ${crossUserRes.status}`,
  );
  assert(
    mocks.getLockCalls() === 0,
    "Cross-user request must fail before acquiring any lock",
  );
});

Deno.test("POST /revalidate ignores starter_unverified templates while enforcing confirmed requirements", async () => {
  const mocks = createRevalidateMocks({
    systemTemplates: [
      {
        id: "tpl-starter-1",
        code: "starter_financial",
        title: "Starter Financial Statement",
        required_document_type: "financial_statement",
        is_mandatory: true,
        accepted_formats: ["application/pdf"],
        provenance_status: "starter_unverified",
        official_source_url: null,
        source_verified_at: null,
        validation_rules: {},
      },
    ],
  });

  const res = await handleRevalidateRequest(
    new Request("http://localhost/functions/v1/revalidate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ applicationId: APP_ID }),
    }),
    {
      authenticateFn: () =>
        Promise.resolve({ ok: true, context: mocks.authCtx }),
      serviceClientFactory: () => mocks.mockServiceClient,
      todayIso: "2026-12-29",
    },
  );

  assert(res.status === 200, `Expected 200, got ${res.status}`);
  const body = await res.json();
  assert(
    body.overallReadiness === "ready" && body.findings.length === 0,
    "starter_unverified template must not generate findings or penalize /revalidate readiness",
  );
});

Deno.test("BH-02: POST /revalidate returns 429 RATE_LIMITED before acquiring lock", async () => {
  const mocks = createRevalidateMocks();
  let lockCalled = false;
  const deniedClient = {
    rpc: (fnName: string) => {
      if (fnName === "consume_gemini_rate_limits") {
        return Promise.resolve({
          data: [{
            allowed: false,
            blocked_bucket: "gemini_user_min",
            current_count: 20,
            retry_after_seconds: 12,
          }],
          error: null,
        });
      }
      lockCalled = true;
      return Promise.resolve({ data: null, error: { message: "unexpected" } });
    },
  } as unknown as SupabaseClient;

  const res = await handleRevalidateRequest(
    new Request("http://localhost/functions/v1/revalidate", {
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
    res.status === 429 && !lockCalled,
    `Expected 429 before acquiring lock, got ${res.status}`,
  );
  assert(res.headers.get("Retry-After") === "12", "Expected Retry-After: 12");
});
