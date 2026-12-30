import type { SupabaseClient, User } from "@supabase/supabase-js";
import type { AuthenticatedContext } from "../_shared/auth.ts";
import { handleTemplatesRequest } from "./handler.ts";

function assert(condition: boolean, message: string): asserts condition {
  if (!condition) {
    throw new Error(message);
  }
}

const APP_ID = "22222222-2222-4222-8222-222222222222";
const OTHER_APP_ID = "99999999-9999-4999-8999-999999999999";
const REQ_ID = "55555555-5555-4555-8555-555555555555";
const OTHER_REQ_ID = "66666666-6666-4666-8666-666666666666";
const USER_ID = "33333333-3333-4333-8333-333333333333";

function createMockClients(options?: {
  ownedAppIds?: string[];
  ownedReqIds?: string[];
}) {
  const ownedApps = new Set(options?.ownedAppIds ?? [APP_ID]);
  const ownedReqs = new Set(options?.ownedReqIds ?? [REQ_ID]);

  const existingReq = {
    id: REQ_ID,
    application_id: APP_ID,
    user_id: USER_ID,
    source_document_id: null,
    code: "valid_passport",
    title: "Passport",
    description: "Original description",
    required_document_type: "passport",
    validation_rules: { mustBeUnexpired: true, requireNameMatch: true },
    source_reference: "Submit passport.",
    status: "proposed",
    confirmed_at: null,
  };

  let serviceUpdates = 0;

  const mockUserSupabase = {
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

      if (table === "application_types" || table === "requirement_templates") {
        return {
          select: () => ({
            order: () => Promise.resolve({ data: [], error: null }),
          }),
        };
      }

      if (table === "application_requirements") {
        return {
          select: () => ({
            eq: (_c1: string, idOrApp: string) => ({
              eq: () => ({
                order: () =>
                  Promise.resolve({
                    data: ownedApps.has(idOrApp) ? [existingReq] : [],
                    error: null,
                  }),
                eq: () => ({
                  maybeSingle: () =>
                    Promise.resolve({
                      data: ownedReqs.has(idOrApp) ? existingReq : null,
                      error: null,
                    }),
                }),
              }),
            }),
          }),
          update: () => {
            throw new Error(
              "Direct authenticated RLS update must not be used on application_requirements",
            );
          },
          insert: () => {
            throw new Error(
              "Direct authenticated RLS insert must not be used on application_requirements",
            );
          },
          delete: () => {
            throw new Error(
              "Direct authenticated RLS delete must not be used on application_requirements",
            );
          },
        };
      }

      throw new Error(`Unexpected table ${table}`);
    },
  } as unknown as SupabaseClient;

  const mockServiceSupabase = {
    from: (table: string) => {
      if (table === "application_requirements") {
        return {
          update: (patch: Record<string, unknown>) => {
            serviceUpdates++;
            return {
              eq: () => ({
                eq: () => ({
                  eq: () => ({
                    select: () => ({
                      single: () =>
                        Promise.resolve({
                          data: { ...existingReq, ...patch },
                          error: null,
                        }),
                    }),
                  }),
                }),
              }),
            };
          },
        };
      }

      throw new Error(`Unexpected service_role table ${table}`);
    },
  } as unknown as SupabaseClient;

  const authCtx: AuthenticatedContext = {
    user: { id: USER_ID } as User,
    userId: USER_ID,
    supabase: mockUserSupabase,
    accessToken: "jwt",
  };

  return {
    authCtx,
    serviceClientFactory: () => mockServiceSupabase,
    getServiceUpdates: () => serviceUpdates,
  };
}

Deno.test("GET /templates requires authentication", async () => {
  const req = new Request("http://localhost/functions/v1/templates");
  const res = await handleTemplatesRequest(req);
  assert(res.status === 401, `Expected 401, got ${res.status}`);
});

Deno.test("GET /templates?applicationId=... reads user application requirements via RLS SELECT", async () => {
  const mocks = createMockClients();
  const req = new Request(
    `http://localhost/functions/v1/templates?applicationId=${APP_ID}`,
  );
  const res = await handleTemplatesRequest(req, {
    authenticateFn: () => Promise.resolve({ ok: true, context: mocks.authCtx }),
  });

  assert(res.status === 200, `Expected 200, got ${res.status}`);
  const body = await res.json();
  assert(
    Array.isArray(body.applicationRequirements) &&
      body.applicationRequirements.length === 1,
    "Expected proposed application requirements",
  );
  assert(
    mocks.getServiceUpdates() === 0,
    "GET /templates should remain read-only via RLS",
  );
});

Deno.test("POST /templates/confirm verifies ownership via RLS and confirms via service_role", async () => {
  const mocks = createMockClients();
  const req = new Request("http://localhost/functions/v1/templates/confirm", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      applicationId: APP_ID,
      requirements: [
        {
          id: REQ_ID,
          title: "Valid Passport (Bio Page)",
          requiredDocumentType: "passport",
          validationRules: { mustBeUnexpired: true, requireNameMatch: true },
          status: "confirmed",
        },
      ],
    }),
  });

  const res = await handleTemplatesRequest(req, {
    authenticateFn: () => Promise.resolve({ ok: true, context: mocks.authCtx }),
    serviceClientFactory: mocks.serviceClientFactory,
  });

  assert(res.status === 200, `Expected 200, got ${res.status}`);
  const body = await res.json();
  assert(body.confirmedCount === 1, "Expected confirmedCount=1");
  assert(
    mocks.getServiceUpdates() === 1,
    "Expected mutation to execute via service_role",
  );
  assert(
    body.requirements[0].status === "confirmed" &&
      typeof body.requirements[0].confirmed_at === "string",
    "Expected confirmed status and confirmed_at timestamp",
  );
});

Deno.test("POST /templates/confirm clears confirmed_at when rejecting a requirement", async () => {
  const mocks = createMockClients();
  const req = new Request("http://localhost/functions/v1/templates/confirm", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      applicationId: APP_ID,
      requirements: [
        {
          id: REQ_ID,
          status: "rejected",
        },
      ],
    }),
  });

  const res = await handleTemplatesRequest(req, {
    authenticateFn: () => Promise.resolve({ ok: true, context: mocks.authCtx }),
    serviceClientFactory: mocks.serviceClientFactory,
  });

  assert(res.status === 200, `Expected 200, got ${res.status}`);
  const body = await res.json();
  assert(body.rejectedCount === 1, "Expected rejectedCount=1");
  assert(
    body.requirements[0].status === "rejected" &&
      body.requirements[0].confirmed_at === null,
    "Expected rejected status and null confirmed_at",
  );
});

Deno.test("POST /templates/confirm rejects cross-user applications without service_role writes", async () => {
  const mocks = createMockClients({ ownedAppIds: [] });
  const req = new Request("http://localhost/functions/v1/templates/confirm", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      applicationId: OTHER_APP_ID,
      requirements: [{ id: REQ_ID, status: "confirmed" }],
    }),
  });

  const res = await handleTemplatesRequest(req, {
    authenticateFn: () => Promise.resolve({ ok: true, context: mocks.authCtx }),
    serviceClientFactory: mocks.serviceClientFactory,
  });

  assert(res.status === 404, `Expected 404, got ${res.status}`);
  assert(
    mocks.getServiceUpdates() === 0,
    "service_role must not update unowned applications",
  );
});

Deno.test("POST /templates/confirm rejects batches with an unowned or cross-app requirement before any write", async () => {
  const mocks = createMockClients({ ownedReqIds: [REQ_ID] });
  const req = new Request("http://localhost/functions/v1/templates/confirm", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      applicationId: APP_ID,
      requirements: [
        { id: REQ_ID, status: "confirmed" },
        { id: OTHER_REQ_ID, status: "confirmed" },
      ],
    }),
  });

  const res = await handleTemplatesRequest(req, {
    authenticateFn: () => Promise.resolve({ ok: true, context: mocks.authCtx }),
    serviceClientFactory: mocks.serviceClientFactory,
  });

  assert(res.status === 404, `Expected 404, got ${res.status}`);
  assert(
    mocks.getServiceUpdates() === 0,
    "No service_role updates may execute if any item in the batch fails ownership checks",
  );
});
