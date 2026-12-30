import type { SupabaseClient, User } from "@supabase/supabase-js";
import type { AuthenticatedContext } from "../_shared/auth.ts";
import { handleAnalyzeRequest } from "./handler.ts";

function assert(condition: boolean, message: string): asserts condition {
  if (!condition) {
    throw new Error(message);
  }
}

const APP_ID = "22222222-2222-4222-8222-222222222222";
const USER_ID = "33333333-3333-4333-8333-333333333333";

function createAnalyzeMocks(options: { reqStatus: "proposed" | "confirmed" }) {
  const insertedRuns: Array<Record<string, unknown>> = [];
  const insertedFindings: Array<Record<string, unknown>> = [];

  const mockSupabase = {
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
                  data: [
                    {
                      id: "req-1",
                      code: "valid_passport",
                      title: "Valid Passport",
                      required_document_type: "passport",
                      validation_rules: { mustBeUnexpired: true },
                      status: options.reqStatus,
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
              eq: () => Promise.resolve({ data: [], error: null }),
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
                        id: "doc-1",
                        document_type: "passport",
                        processing_status: "extracted",
                        uploaded_at: "2026-12-10T00:00:00Z",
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
                  data: [
                    {
                      document_id: "doc-1",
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
                  ],
                  error: null,
                }),
            }),
          }),
        };
      }

      throw new Error(`Unexpected select table ${table}`);
    },
  } as unknown as SupabaseClient;

  const mockServiceClient = {
    from: (table: string) => {
      if (table === "verification_runs") {
        return {
          insert: (row: Record<string, unknown>) => {
            insertedRuns.push(row);
            return {
              select: () => ({
                single: () =>
                  Promise.resolve({
                    data: { id: "run-1" },
                    error: null,
                  }),
              }),
            };
          },
        };
      }
      if (table === "verification_findings") {
        return {
          insert: (rows: Array<Record<string, unknown>>) => {
            insertedFindings.push(...rows);
            return {
              select: () => Promise.resolve({ data: rows, error: null }),
            };
          },
        };
      }
      return {
        update: () => ({
          eq: () => ({
            eq: () => Promise.resolve({ error: null }),
          }),
        }),
      };
    },
  } as unknown as SupabaseClient;

  const authCtx: AuthenticatedContext = {
    user: { id: USER_ID } as User,
    userId: USER_ID,
    supabase: mockSupabase,
    accessToken: "jwt",
  };

  return { authCtx, mockServiceClient, insertedRuns, insertedFindings };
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

Deno.test("POST /analyze blocks verification when requirements are unconfirmed", async () => {
  const { authCtx, mockServiceClient } = createAnalyzeMocks({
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
});

Deno.test("POST /analyze reuses valid extractions, computes deterministic score, and persists run", async () => {
  const { authCtx, mockServiceClient, insertedRuns } = createAnalyzeMocks({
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
  assert(insertedRuns.length === 1, "Expected verification_runs insert");
  assert(
    typeof insertedRuns[0].created_at === "string" &&
      insertedRuns[0].created_at === insertedRuns[0].completed_at,
    "created_at and completed_at must be synchronized to satisfy CHECK constraint",
  );
});
