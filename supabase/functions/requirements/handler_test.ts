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
    storage: {
      from: () => ({
        createSignedUrl: () =>
          Promise.resolve({
            data: { signedUrl: "https://signed.example/doc" },
            error: null,
          }),
      }),
    },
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
    rpc: (fnName: string) => {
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
      return Promise.resolve({ data: null, error: { message: "unknown rpc" } });
    },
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

Deno.test("requirements/extract returns 422 UNSUPPORTED_MEDIA_TYPE for unsupported document MIME type", async () => {
  const UNSUPPORTED_DOC_ID = "77777777-7777-4777-8777-777777777777";
  const mocks = createMockClients({
    docsById: {
      [UNSUPPORTED_DOC_ID]: {
        id: UNSUPPORTED_DOC_ID,
        application_id: VALID_APP_ID,
        user_id: VALID_USER_ID,
        original_filename: "notes.txt",
        storage_path: `${VALID_USER_ID}/${VALID_APP_ID}/notes.txt`,
        mime_type: "text/plain",
        file_size: 256,
        document_type: "unknown",
        processing_status: "uploaded",
      },
    },
  });

  const req = new Request(
    "http://localhost/functions/v1/requirements/extract",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        applicationId: VALID_APP_ID,
        sourceType: "document",
        documentId: UNSUPPORTED_DOC_ID,
      }),
    },
  );

  const res = await handleRequirementsRequest(req, {
    authenticateFn: () => Promise.resolve({ ok: true, context: mocks.authCtx }),
    serviceClientFactory: mocks.serviceClientFactory,
  });

  assert(res.status === 422, `Expected 422, got ${res.status}`);
  const body = await res.json();
  assert(
    body.error.code === "UNSUPPORTED_MEDIA_TYPE",
    `Expected UNSUPPORTED_MEDIA_TYPE, got ${body.error.code}`,
  );
  assert(
    !mocks.wasServiceClientInvoked(),
    "service_role must not run for unsupported MIME types",
  );
});

Deno.test("requirements/extract keeps literally verified https URL from text and strips hallucinated URLs", async () => {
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
                        title: "Official Passport",
                        description: "Verify identity and citizenship.",
                        requiredDocumentType: "passport",
                        isMandatory: true,
                        acceptedFormats: ["application/pdf", "invalid/type"],
                        validityGuidance:
                          "Valid for at least 6 months beyond entry.",
                        officialSourceUrl:
                          "https://travel.example.gov/passports/rules",
                        obtainInstructions:
                          "Apply through your national passport office.",
                        mustBeUnexpired: true,
                      },
                      {
                        title: "Hallucinated Portal Form",
                        description: "Upload supplement.",
                        requiredDocumentType: "visa_form",
                        isMandatory: false,
                        acceptedFormats: [],
                        officialSourceUrl:
                          "https://invented-hallucinated-url.example/fake",
                        obtainInstructions: "Download from official portal.",
                        mustBeUnexpired: false,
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
        guidelineText:
          "Official passport rules are published at https://travel.example.gov/passports/rules for applicants.",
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
    mocks.upsertedRows.length === 2,
    `Expected 2 upserted rows, got ${mocks.upsertedRows.length}`,
  );
  assert(
    mocks.upsertedRows[0].official_source_url ===
      "https://travel.example.gov/passports/rules",
    "Expected literally present https URL to be preserved",
  );
  assert(
    Array.isArray(mocks.upsertedRows[0].accepted_formats) &&
      mocks.upsertedRows[0].accepted_formats.length === 1 &&
      mocks.upsertedRows[0].accepted_formats[0] === "application/pdf",
    "Expected invalid MIME entry stripped while keeping valid application/pdf",
  );
  assert(
    mocks.upsertedRows[0].provenance_status === "ai_proposed",
    "Expected provenance_status=ai_proposed",
  );
  assert(
    mocks.upsertedRows[1].official_source_url === null,
    "Expected hallucinated URL not in source text to be stripped to null",
  );
  assert(
    mocks.upsertedRows[1].is_mandatory === false,
    "Expected is_mandatory=false preserved",
  );
  assert(
    Array.isArray(mocks.upsertedRows[1].accepted_formats) &&
      mocks.upsertedRows[1].accepted_formats.length === 4,
    "Expected empty acceptedFormats fallback to 4 non-empty supported MIME defaults",
  );
});

Deno.test("requirements/extract forces official_source_url=null for binary document uploads", async () => {
  const mocks = createMockClients({
    docsById: {
      [VALID_DOC_ID]: {
        id: VALID_DOC_ID,
        application_id: VALID_APP_ID,
        user_id: VALID_USER_ID,
        original_filename: "guidelines.pdf",
        storage_path: `${VALID_USER_ID}/${VALID_APP_ID}/guidelines.pdf`,
        mime_type: "application/pdf",
        file_size: 4,
        document_type: "unknown",
        processing_status: "uploaded",
      },
    },
  });

  const mockFetch: typeof fetch = (url, init) => {
    const target = String(url);
    if (target.includes("upload/v1beta/files")) {
      return Promise.resolve(
        new Response(null, {
          status: 200,
          headers: { "X-Goog-Upload-URL": "https://upload.example/resumable" },
        }),
      );
    }
    if (target === "https://upload.example/resumable") {
      return Promise.resolve(
        Response.json({
          file: {
            name: "files/guideline-1",
            uri:
              "https://generativelanguage.googleapis.com/v1beta/files/guideline-1",
            mimeType: "application/pdf",
          },
        }),
      );
    }
    if (init?.method === "DELETE") {
      return Promise.resolve(new Response(null, { status: 200 }));
    }
    return Promise.resolve(
      Response.json({
        candidates: [
          {
            content: {
              parts: [
                {
                  text: JSON.stringify({
                    requirements: [
                      {
                        title: "Official Passport",
                        description: "Identity verification.",
                        requiredDocumentType: "passport",
                        officialSourceUrl:
                          "https://unverified-from-binary-pdf.example/doc",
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
  };

  const req = new Request(
    "http://localhost/functions/v1/requirements/extract",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        applicationId: VALID_APP_ID,
        sourceType: "document",
        documentId: VALID_DOC_ID,
      }),
    },
  );

  const res = await handleRequirementsRequest(req, {
    authenticateFn: () => Promise.resolve({ ok: true, context: mocks.authCtx }),
    serviceClientFactory: mocks.serviceClientFactory,
    fetchFn: () =>
      Promise.resolve(
        new Response(new Uint8Array([37, 80, 68, 70, 45]), {
          status: 200,
          headers: { "Content-Length": "5", "Content-Type": "application/pdf" },
        }),
      ),
    gemini: {
      fetchFn: mockFetch,
      apiKey: "test-gemini-key",
      model: "gemini-3.5-flash-lite",
    },
  });

  assert(res.status === 200, `Expected 200, got ${res.status}`);
  assert(
    mocks.upsertedRows[0].official_source_url === null,
    "Binary guideline extraction must force official_source_url=null since Edge Runtime cannot independently verify URLs in binary files",
  );
});

Deno.test("BH-02: POST /requirements/extract returns 429 RATE_LIMITED before invoking Gemini", async () => {
  const mocks = createMockClients();
  let geminiCalled = false;
  const deniedClient = {
    rpc: () =>
      Promise.resolve({
        data: [{
          allowed: false,
          blocked_bucket: "gemini_extract",
          current_count: 10,
          retry_after_seconds: 25,
        }],
        error: null,
      }),
  } as unknown as SupabaseClient;

  const res = await handleRequirementsRequest(
    new Request("http://localhost/functions/v1/requirements/extract", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        applicationId: VALID_APP_ID,
        sourceType: "text",
        guidelineText:
          "Applicants must provide a valid passport and recent bank statement.",
      }),
    }),
    {
      authenticateFn: () =>
        Promise.resolve({ ok: true, context: mocks.authCtx }),
      serviceClientFactory: () => deniedClient,
      gemini: {
        fetchFn: () => {
          geminiCalled = true;
          return Promise.reject(new Error("Should not call Gemini"));
        },
        apiKey: "test-key",
        model: "gemini-3.5-flash-lite",
      },
    },
  );

  assert(
    res.status === 429 && !geminiCalled,
    `Expected 429 before Gemini, got ${res.status}`,
  );
  assert(res.headers.get("Retry-After") === "25", "Expected Retry-After: 25");
});
