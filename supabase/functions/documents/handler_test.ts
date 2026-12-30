import type { SupabaseClient, User } from "@supabase/supabase-js";
import type { AuthenticatedContext } from "../_shared/auth.ts";
import { handleDocumentsRequest } from "./handler.ts";

function assert(condition: boolean, message: string): asserts condition {
  if (!condition) {
    throw new Error(message);
  }
}

const VALID_DOC_ID = "11111111-1111-4111-8111-111111111111";
const NEW_DOC_ID = "88888888-8888-4888-8888-888888888888";
const VALID_APP_ID = "22222222-2222-4222-8222-222222222222";
const OTHER_APP_ID = "99999999-9999-4999-8999-999999999999";
const VALID_USER_ID = "33333333-3333-4333-8333-333333333333";

function createMockAuthContext(options?: {
  docsById?: Record<string, Record<string, unknown>>;
  onDeleteDoc?: (id: string) => void;
}): AuthenticatedContext {
  const defaultDocs: Record<string, Record<string, unknown>> =
    options?.docsById ??
      {
        [VALID_DOC_ID]: {
          id: VALID_DOC_ID,
          application_id: VALID_APP_ID,
          user_id: VALID_USER_ID,
          original_filename: "passport.pdf",
          storage_path: `${VALID_USER_ID}/${VALID_APP_ID}/passport.pdf`,
          mime_type: "application/pdf",
          file_size: 2048,
          document_type: "unknown",
          processing_status: "uploaded",
        },
        [NEW_DOC_ID]: {
          id: NEW_DOC_ID,
          application_id: VALID_APP_ID,
          user_id: VALID_USER_ID,
          original_filename: "passport_v2.pdf",
          storage_path: `${VALID_USER_ID}/${VALID_APP_ID}/passport_v2.pdf`,
          mime_type: "application/pdf",
          file_size: 4096,
          document_type: "unknown",
          processing_status: "uploaded",
        },
      };

  const mockSupabase = {
    from: () => ({
      select: () => ({
        eq: (_col: string, idVal: string) => ({
          eq: () => ({
            maybeSingle: () =>
              Promise.resolve({
                data: defaultDocs[idVal] ?? null,
                error: null,
              }),
          }),
        }),
      }),
      delete: () => ({
        eq: (_col: string, idVal: string) => ({
          eq: () => {
            options?.onDeleteDoc?.(idVal);
            return Promise.resolve({ error: null });
          },
        }),
      }),
    }),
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

  return {
    user: { id: VALID_USER_ID } as User,
    userId: VALID_USER_ID,
    supabase: mockSupabase,
    accessToken: "valid-jwt",
  };
}

function createMockServiceClient(
  insertedRecords: Array<Record<string, unknown>>,
): SupabaseClient {
  return {
    from: (table: string) => {
      if (table === "extraction_results") {
        return {
          insert: (row: Record<string, unknown>) => {
            insertedRecords.push(row);
            return {
              select: () => ({
                single: () =>
                  Promise.resolve({
                    data: { id: "44444444-4444-4444-8444-444444444444" },
                    error: null,
                  }),
              }),
            };
          },
          update: () => ({
            eq: () => Promise.resolve({ error: null }),
          }),
        };
      }

      if (table === "verification_runs") {
        return {
          update: () => ({
            eq: () => ({
              eq: () => ({
                eq: () => ({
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
      }

      return {
        update: (patch: Record<string, unknown>) => ({
          eq: () => ({
            eq: () => {
              const chain = {
                neq: () => ({
                  select: () =>
                    Promise.resolve({
                      data: patch.processing_status === "processing"
                        ? [{ id: VALID_DOC_ID }]
                        : [],
                      error: null,
                    }),
                }),
                then: (
                  resolve: (v: { error: null }) => void,
                ) => resolve({ error: null }),
              };
              return chain;
            },
          }),
        }),
      };
    },
  } as unknown as SupabaseClient;
}

Deno.test("documents endpoint rejects unauthenticated requests with 401 and strict CORS", async () => {
  const req = new Request("http://localhost/functions/v1/documents/classify", {
    method: "POST",
    headers: {
      Origin: "http://localhost:3000",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ documentId: VALID_DOC_ID }),
  });

  const res = await handleDocumentsRequest(req);
  assert(res.status === 401, `Expected 401, got ${res.status}`);
  assert(
    res.headers.get("Access-Control-Allow-Origin") === "http://localhost:3000",
    "Expected allowlisted Origin, never *",
  );
});

Deno.test("documents endpoint rejects client-supplied user_id or newStoragePath", async () => {
  const authCtx = createMockAuthContext();
  const serviceClient = createMockServiceClient([]);

  const userReq = new Request(
    "http://localhost/functions/v1/documents/classify",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ documentId: VALID_DOC_ID, user_id: "spoofed" }),
    },
  );
  const userRes = await handleDocumentsRequest(userReq, {
    authenticateFn: () => Promise.resolve({ ok: true, context: authCtx }),
    serviceClientFactory: () => serviceClient,
  });
  assert(userRes.status === 400, `Expected 400, got ${userRes.status}`);

  const pathReq = new Request(
    "http://localhost/functions/v1/documents/replace",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        oldDocumentId: VALID_DOC_ID,
        newDocumentId: NEW_DOC_ID,
        newStoragePath: "attacker/path.pdf",
      }),
    },
  );
  const pathRes = await handleDocumentsRequest(pathReq, {
    authenticateFn: () => Promise.resolve({ ok: true, context: authCtx }),
    serviceClientFactory: () => serviceClient,
  });
  assert(pathRes.status === 400, `Expected 400, got ${pathRes.status}`);
});

Deno.test("documents/extract streams from Storage to Gemini and persists extraction_results", async () => {
  const authCtx = createMockAuthContext();
  const inserted: Array<Record<string, unknown>> = [];
  const serviceClient = createMockServiceClient(inserted);
  let geminiFileDeleted = false;

  const mockFetch: typeof fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input.toString();

    if (url === "https://storage.local/signed-doc") {
      return new Response(new Uint8Array([37, 80, 68, 70]), {
        status: 200,
        headers: {
          "Content-Length": "4",
          "Content-Type": "application/pdf",
        },
      });
    }

    if (url.endsWith("/upload/v1beta/files")) {
      return new Response(null, {
        status: 200,
        headers: { "x-goog-upload-url": "https://upload.local/session" },
      });
    }

    if (url === "https://upload.local/session") {
      if (init?.body instanceof ReadableStream) {
        await new Response(init.body).arrayBuffer();
      }
      return Response.json({
        file: {
          uri: "https://generativelanguage.googleapis.com/v1beta/files/temp1",
          name: "files/temp1",
          mimeType: "application/pdf",
        },
      });
    }

    if (url.includes(":generateContent")) {
      return Response.json({
        candidates: [
          {
            content: {
              parts: [
                {
                  text: JSON.stringify({
                    documentType: "Passport",
                    confidence: 0.96,
                    qualityStatus: "ok",
                    qualityIssues: [],
                    extractedFields: {
                      applicantName: "Alex Rivera",
                      expiryDate: "2030-05-01",
                    },
                  }),
                },
              ],
            },
          },
        ],
      });
    }

    if (url.endsWith("/v1beta/files/temp1") && init?.method === "DELETE") {
      geminiFileDeleted = true;
      return new Response(null, { status: 200 });
    }

    return new Response("not found", { status: 404 });
  };

  const req = new Request("http://localhost/functions/v1/documents/extract", {
    method: "POST",
    headers: {
      Origin: "http://localhost:3000",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ documentId: VALID_DOC_ID }),
  });

  const res = await handleDocumentsRequest(req, {
    authenticateFn: () => Promise.resolve({ ok: true, context: authCtx }),
    serviceClientFactory: () => serviceClient,
    fetchFn: mockFetch,
    gemini: {
      fetchFn: mockFetch,
      apiKey: "test-gemini-key",
      model: "gemini-3.5-flash-lite",
    },
  });

  assert(res.status === 200, `Expected 200, got ${res.status}`);
  const body = await res.json();
  assert(
    body.documentType === "passport",
    "Expected normalized snake_case type",
  );
  assert(body.processingStatus === "extracted", "Expected extracted status");
  assert(
    body.extractionModel === "gemini-3.5-flash-lite",
    "Expected configured model",
  );
  assert(inserted.length === 1, "Expected extraction_results insert");
  assert(geminiFileDeleted, "Expected ephemeral Gemini file deletion");
});

Deno.test("documents/replace rejects cross-application documents and deletes old doc on success", async () => {
  const deletedDocIds: string[] = [];
  const authCtx = createMockAuthContext({
    onDeleteDoc: (id) => deletedDocIds.push(id),
  });
  const serviceClient = createMockServiceClient([]);

  const req = new Request("http://localhost/functions/v1/documents/replace", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      oldDocumentId: VALID_DOC_ID,
      newDocumentId: NEW_DOC_ID,
    }),
  });

  const res = await handleDocumentsRequest(req, {
    authenticateFn: () => Promise.resolve({ ok: true, context: authCtx }),
    serviceClientFactory: () => serviceClient,
    storageDeleteFn: () => Promise.resolve("deleted"),
  });

  assert(res.status === 200, `Expected 200, got ${res.status}`);
  const body = await res.json();
  assert(body.replacedDocumentId === VALID_DOC_ID, "Expected oldDocumentId");
  assert(body.newDocumentId === NEW_DOC_ID, "Expected newDocumentId");
  assert(deletedDocIds[0] === VALID_DOC_ID, "Expected old DB row deleted");

  const mismatchCtx = createMockAuthContext({
    docsById: {
      [VALID_DOC_ID]: {
        id: VALID_DOC_ID,
        application_id: VALID_APP_ID,
        user_id: VALID_USER_ID,
        original_filename: "a.pdf",
        storage_path: `${VALID_USER_ID}/${VALID_APP_ID}/a.pdf`,
        mime_type: "application/pdf",
        file_size: 100,
        document_type: "passport",
        processing_status: "extracted",
      },
      [NEW_DOC_ID]: {
        id: NEW_DOC_ID,
        application_id: OTHER_APP_ID,
        user_id: VALID_USER_ID,
        original_filename: "b.pdf",
        storage_path: `${VALID_USER_ID}/${OTHER_APP_ID}/b.pdf`,
        mime_type: "application/pdf",
        file_size: 100,
        document_type: "passport",
        processing_status: "uploaded",
      },
    },
  });

  const mismatchRes = await handleDocumentsRequest(req, {
    authenticateFn: () => Promise.resolve({ ok: true, context: mismatchCtx }),
    serviceClientFactory: () => serviceClient,
  });
  assert(
    mismatchRes.status === 400,
    `Expected 400 APPLICATION_MISMATCH, got ${mismatchRes.status}`,
  );
});

Deno.test("DELETE /documents/:id preserves DB row when Storage cleanup fails", async () => {
  const deletedDocIds: string[] = [];
  const authCtx = createMockAuthContext({
    onDeleteDoc: (id) => deletedDocIds.push(id),
  });
  const serviceClient = createMockServiceClient([]);

  const req = new Request(
    `http://localhost/functions/v1/documents/${VALID_DOC_ID}`,
    { method: "DELETE" },
  );

  const res = await handleDocumentsRequest(req, {
    authenticateFn: () => Promise.resolve({ ok: true, context: authCtx }),
    serviceClientFactory: () => serviceClient,
    storageDeleteFn: () => Promise.resolve("failed"),
  });

  assert(res.status === 503, `Expected 503, got ${res.status}`);
  assert(
    deletedDocIds.length === 0,
    "DB record must NOT be deleted when Storage cleanup fails",
  );
});

Deno.test("documents/extract returns 409 when document is already processing", async () => {
  const authCtx = createMockAuthContext({
    docsById: {
      [VALID_DOC_ID]: {
        id: VALID_DOC_ID,
        application_id: VALID_APP_ID,
        user_id: VALID_USER_ID,
        original_filename: "passport.pdf",
        storage_path: `${VALID_USER_ID}/${VALID_APP_ID}/passport.pdf`,
        mime_type: "application/pdf",
        file_size: 2048,
        document_type: "unknown",
        processing_status: "processing",
      },
    },
  });
  const serviceClient = createMockServiceClient([]);

  const req = new Request("http://localhost/functions/v1/documents/extract", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ documentId: VALID_DOC_ID }),
  });

  const res = await handleDocumentsRequest(req, {
    authenticateFn: () => Promise.resolve({ ok: true, context: authCtx }),
    serviceClientFactory: () => serviceClient,
  });

  assert(res.status === 409, `Expected 409, got ${res.status}`);
  const body = await res.json();
  assert(
    body.error.code === "EXTRACTION_IN_PROGRESS",
    "Expected EXTRACTION_IN_PROGRESS",
  );
});
