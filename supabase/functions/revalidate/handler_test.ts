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

Deno.test("POST /revalidate marks prior runs stale while preserving history and reuses unchanged extractions", async () => {
  let staleUpdateCalled = false;
  let deletedAnyRun = false;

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
                        id: "doc-new",
                        document_type: "passport",
                        processing_status: "extracted",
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
                  data: [
                    {
                      document_id: "doc-new",
                      extraction_status: "succeeded",
                      extracted_data: {
                        qualityStatus: "ok",
                        qualityIssues: [],
                        fields: {
                          applicantName: "Alex Rivera",
                          expiryDate: "2032-01-01",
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
      throw new Error(`Unexpected table ${table}`);
    },
  } as unknown as SupabaseClient;

  const mockServiceClient = {
    from: (table: string) => {
      if (table === "verification_runs") {
        return {
          update: (patch: Record<string, unknown>) => {
            if (patch.is_stale === true) staleUpdateCalled = true;
            return {
              eq: () => ({
                eq: () => ({
                  eq: () => ({
                    neq: () => ({
                      select: () =>
                        Promise.resolve({
                          data: [{ id: "old-run-1" }],
                          error: null,
                        }),
                    }),
                  }),
                }),
              }),
            };
          },
          insert: () => ({
            select: () => ({
              single: () =>
                Promise.resolve({ data: { id: "run-2" }, error: null }),
            }),
          }),
          delete: () => {
            deletedAnyRun = true;
            return {};
          },
        };
      }
      return {
        update: () => ({
          eq: () => ({ eq: () => Promise.resolve({ error: null }) }),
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

  const req = new Request("http://localhost/functions/v1/revalidate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      applicationId: APP_ID,
      invalidationReason: "document_replaced",
    }),
  });

  const res = await handleRevalidateRequest(req, {
    authenticateFn: () => Promise.resolve({ ok: true, context: authCtx }),
    serviceClientFactory: () => mockServiceClient,
    todayIso: "2026-12-29",
  });

  assert(res.status === 200, `Expected 200, got ${res.status}`);
  const body = await res.json();
  assert(staleUpdateCalled, "Expected prior runs to be marked is_stale=true");
  assert(!deletedAnyRun, "Historical verification runs must never be deleted");
  assert(body.invalidatedRunCount === 1, "Expected 1 invalidated prior run");
  assert(body.verificationRunId === "run-2", "Expected new run ID");
});
