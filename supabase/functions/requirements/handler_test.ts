import type { SupabaseClient, User } from "@supabase/supabase-js";
import type { AuthenticatedContext } from "../_shared/auth.ts";
import { handleRequirementsRequest } from "./handler.ts";

function assert(condition: boolean, message: string): asserts condition {
  if (!condition) {
    throw new Error(message);
  }
}

const VALID_APP_ID = "22222222-2222-4222-8222-222222222222";
const OTHER_APP_ID = "99999999-9999-4999-8999-999999999999";
const VALID_DOC_ID = "11111111-1111-4111-8111-111111111111";
const OTHER_DOC_ID = "44444444-4444-4444-8444-444444444444";
const VALID_USER_ID = "33333333-3333-4333-8333-333333333333";

function createMockClients(options?: {
  ownedApplicationIds?: string[];
  docsById?: Record<string, Record<string, unknown>>;
  existingRequirements?: Array<{ code: string; status: string }>;
}) {
  const ownedApps = new Set(options?.ownedApplicationIds ?? [VALID_APP_ID]);
  const docsById = options?.docsById ?? {
    [VALID_DOC_ID]: {
      id: VALID_DOC_ID,
      application_id: VALID_APP_ID,
      user_id: VALID_USER_ID,
      original_filename: "guidelines.pdf",
      storage_path: `${VALID_USER_ID}/${VALID_APP_ID}/guidelines.pdf`,
      mime_type: "application/pdf",
      file_size: 2048,
      document_type: "unknown",
      processing_status: "uploaded",
    },
    [OTHER_DOC_ID]: {
      id: OTHER_DOC_ID,
      application_id: OTHER_APP_ID,
      user_id: VALID_USER_ID,
      original_filename: "other_app_guidelines.pdf",
      storage_path: `${VALID_USER_ID}/${OTHER_APP_ID}/other_app_guidelines.pdf`,
      mime_type: "application/pdf",
      file_size: 2048,
      document_type: "unknown",
      processing_status: "uploaded",
    },
  };
  const existingReqs = options?.existingRequirements ?? [
    { code: "already_confirmed_req", status: "confirmed" },
  ];

  const writtenTables: string[] = [];
  const upsertedRows: Array<Record<string, unknown>> = [];
  let serviceClientInvoked = false;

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

      if (table === "documents") {
        return {
          select: () => ({
            eq: (_col: string, docId: string) => ({
              eq: () => ({
                maybeSingle: () =>
                  Promise.resolve({
                    data: docsById[docId] ?? null,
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
                  data: existingReqs,
                  error: null,
                }),
            }),
          }),
          upsert: () => {
            throw new Error(
              "Direct authenticated RLS write must not be used on application_requirements",
            );
          },
          insert: () => {
            throw new Error(
              "Direct authenticated RLS write must not be used on application_requirements",
            );
          },
          update: () => {
            throw new Error(
              "Direct authenticated RLS write must not be used on application_requirements",
            );
          },
        };
      }

      throw new Error(`Unexpected user table access: ${table}`);
    },
  } as unknown as SupabaseClient;

  const mockServiceSupabase = {
    from: (table: string) => {
      if (table === "application_requirements") {
        return {
          upsert: (rows: Array<Record<string, unknown>>) => {
            serviceClientInvoked = true;
            writtenTables.push(table);
            upsertedRows.push(...rows);
            return {
              select: () =>
                Promise.resolve({
                  data: rows.map((r, i) => ({
                    id: `req-uuid-${i + 1}`,
                    ...r,
                    created_at: "2026-12-29T00:00:00Z",
                    updated_at: "2026-12-29T00:00:00Z",
                  })),
                  error: null,
                }),
            };
          },
        };
      }
      throw new Error(`Unexpected service_role table write: ${table}`);
    },
  } as unknown as SupabaseClient;

  const authCtx: AuthenticatedContext = {
    user: { id: VALID_USER_ID } as User,
    userId: VALID_USER_ID,
    supabase: mockUserSupabase,
    accessToken: "valid-jwt",
  };

  return {
    authCtx,
    serviceClientFactory: () => mockServiceSupabase,
    writtenTables,
    upsertedRows,
    wasServiceClientInvoked: () => serviceClientInvoked,
  };
}

Deno.test("requirements/extract requires authentication", async () => {
  const req = new Request(
    "http://localhost/functions/v1/requirements/extract",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        applicationId: VALID_APP_ID,
        sourceType: "text",
        guidelineText:
          "Applicants must provide a valid passport and transcript.",
      }),
    },
  );

  const res = await handleRequirementsRequest(req);
  assert(res.status === 401, `Expected 401, got ${res.status}`);
});

Deno.test("requirements/extract writes proposed rules via service_role only after RLS ownership check", async () => {
  const mocks = createMockClients();

  const mockFetch: typeof fetch = () =>
    Promise.resolve(
      Response.json({
        candidates: [
          {
            content: {
              parts: [
                {
                  text: JSON.stringify({
                    requirements: [
                      {
                        title: "Valid Passport Copy",
                        description: "Must be unexpired at submission.",
                        requiredDocumentType: "passport",
                        mustBeUnexpired: true,
                        requireNameMatch: true,
                        sourceQuote: "Submit a valid unexpired passport.",
                      },
                    ],
                  }),
                },
              ],
            },
          },
        ],
      }),
    );

  const req = new Request(
    "http://localhost/functions/v1/requirements/extract",
    {
      method: "POST",
      headers: {
        Origin: "http://localhost:3000",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        applicationId: VALID_APP_ID,
        sourceType: "text",
        guidelineText:
          "Applicants must submit a valid unexpired passport and official academic transcript.",
      }),
    },
  );

  const res = await handleRequirementsRequest(req, {
    authenticateFn: () => Promise.resolve({ ok: true, context: mocks.authCtx }),
    serviceClientFactory: mocks.serviceClientFactory,
    gemini: {
      fetchFn: mockFetch,
      apiKey: "test-gemini-key",
      model: "gemini-3.5-flash-lite",
    },
  });

  assert(res.status === 200, `Expected 200, got ${res.status}`);
  const body = await res.json();
  assert(body.status === "proposed", "Expected proposed status");
  assert(
    body.requiresUserConfirmation === true,
    "Expected requiresUserConfirmation=true",
  );
  assert(
    mocks.writtenTables.length === 1 &&
      mocks.writtenTables[0] === "application_requirements",
    "Must write strictly to application_requirements via service_role",
  );
  assert(
    mocks.upsertedRows[0]?.status === "proposed" &&
      mocks.upsertedRows[0]?.confirmed_at === null &&
      mocks.upsertedRows[0]?.user_id === VALID_USER_ID,
    "Extracted requirements must default to proposed, unconfirmed, and JWT user_id",
  );
});

Deno.test("requirements/extract does not overwrite already confirmed requirement codes", async () => {
  const mocks = createMockClients();

  const mockFetch: typeof fetch = () =>
    Promise.resolve(
      Response.json({
        candidates: [
          {
            content: {
              parts: [
                {
                  text: JSON.stringify({
                    requirements: [
                      {
                        code: "already_confirmed_req",
                        title: "Already Confirmed Requirement",
                        requiredDocumentType: "passport",
                      },
                    ],
                  }),
                },
              ],
            },
          },
        ],
      }),
    );

  const req = new Request(
    "http://localhost/functions/v1/requirements/extract",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        applicationId: VALID_APP_ID,
        sourceType: "text",
        guidelineText: "Applicants must submit an already confirmed passport.",
      }),
    },
  );

  const res = await handleRequirementsRequest(req, {
    authenticateFn: () => Promise.resolve({ ok: true, context: mocks.authCtx }),
    serviceClientFactory: mocks.serviceClientFactory,
    gemini: {
      fetchFn: mockFetch,
      apiKey: "test-gemini-key",
      model: "gemini-3.5-flash-lite",
    },
  });

  assert(res.status === 200, `Expected 200, got ${res.status}`);
  assert(
    mocks.upsertedRows.length === 0 && !mocks.wasServiceClientInvoked(),
    "Already confirmed requirement codes must not be overwritten to proposed",
  );
});

Deno.test("requirements/extract rejects cross-user applications without service-role writes", async () => {
  const mocks = createMockClients({ ownedApplicationIds: [] });

  const req = new Request(
    "http://localhost/functions/v1/requirements/extract",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        applicationId: OTHER_APP_ID,
        sourceType: "text",
        guidelineText: "Applicants must submit a passport and transcript.",
      }),
    },
  );

  const res = await handleRequirementsRequest(req, {
    authenticateFn: () => Promise.resolve({ ok: true, context: mocks.authCtx }),
    serviceClientFactory: mocks.serviceClientFactory,
  });

  assert(res.status === 404, `Expected 404, got ${res.status}`);
  assert(
    !mocks.wasServiceClientInvoked(),
    "service_role must not run when application is unowned",
  );
});

Deno.test("requirements/extract rejects cross-application source documents without service-role writes", async () => {
  const mocks = createMockClients();

  const req = new Request(
    "http://localhost/functions/v1/requirements/extract",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        applicationId: VALID_APP_ID,
        sourceType: "document",
        documentId: OTHER_DOC_ID,
      }),
    },
  );

  const res = await handleRequirementsRequest(req, {
    authenticateFn: () => Promise.resolve({ ok: true, context: mocks.authCtx }),
    serviceClientFactory: mocks.serviceClientFactory,
  });

  assert(res.status === 404, `Expected 404, got ${res.status}`);
  assert(
    !mocks.wasServiceClientInvoked(),
    "service_role must not run when source document belongs to another application",
  );
});
