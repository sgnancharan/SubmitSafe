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
      update: () => {
        throw new Error(
          "Direct authenticated RLS UPDATE must not be used on documents (BH-01)",
        );
      },
      delete: () => {
        throw new Error(
          "Direct authenticated RLS DELETE must not be used on documents (BH-01)",
        );
      },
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
  options?: {
    initialProcessingStatus?: string;
    initialStartedAt?: string | null;
    initialToken?: string | null;
    onDeleteDoc?: (filters: Record<string, string>) => void;
    failInvalidateRuns?: boolean;
    failAppUpdate?: boolean;
    failDeleteDoc?: boolean;
    failExtractionResultsUpdate?: boolean;
    loseLockBeforeStorage?: boolean;
    loseLockDuringDelete?: boolean;
  },
): SupabaseClient & {
  getState: () => {
    docStatus: string;
    activeToken: string | null;
    startedAt: string | null;
  };
  forceReclaimByOtherWorker: (token?: string) => void;
} {
  let activeToken: string | null = options?.initialToken !== undefined
    ? options.initialToken
    : options?.initialProcessingStatus === "processing"
    ? "existing-token"
    : null;
  let docStatus = options?.initialProcessingStatus ?? "uploaded";
  let startedAt = options?.initialStartedAt ?? null;
  let renewCalls = 0;
  let appLock: {
    userId: string;
    token: string;
    expiresAtMs: number;
  } | null = null;
  const rpcTrace: string[] = [];

  function makeChain(
    table: string,
    op: "update" | "delete",
    payload?: Record<string, unknown>,
  ) {
    const filters: Record<string, string> = {};
    const execute = () => {
      if (table === "verification_runs" && op === "update") {
        if (options?.failInvalidateRuns) {
          return Promise.resolve({
            data: null,
            error: { message: "verification_runs update failed" },
          });
        }
        return Promise.resolve({ data: [{ id: "old-run-1" }], error: null });
      }
      if (table === "applications" && op === "update") {
        if (options?.failAppUpdate) {
          return Promise.resolve({
            data: null,
            error: { message: "applications update failed" },
          });
        }
        return Promise.resolve({ error: null });
      }
      if (table === "extraction_results" && op === "update") {
        if (options?.failExtractionResultsUpdate) {
          return Promise.resolve({
            data: null,
            error: { message: "extraction_results update failed" },
          });
        }
        return Promise.resolve({ error: null });
      }
      if (table === "documents" && op === "update") {
        const matchesToken = !("processing_token" in filters) ||
          filters.processing_token === activeToken;
        const matchesStatus = !("processing_status" in filters) ||
          filters.processing_status === docStatus;
        if (matchesToken && matchesStatus && payload) {
          if (typeof payload.processing_status === "string") {
            docStatus = payload.processing_status;
          }
          if (
            payload.processing_started_at === null ||
            typeof payload.processing_started_at === "string"
          ) {
            startedAt = payload.processing_started_at;
          }
          if (
            payload.processing_token === null ||
            typeof payload.processing_token === "string"
          ) {
            activeToken = payload.processing_token;
          }
        }
        return Promise.resolve({ error: null });
      }
      if (table === "documents" && op === "delete") {
        if (options?.failDeleteDoc) {
          return Promise.resolve({
            data: null,
            error: { message: "documents delete failed" },
          });
        }
        const tokenMatches = !("processing_token" in filters) ||
          filters.processing_token === activeToken;
        const statusMatches = !("processing_status" in filters) ||
          filters.processing_status === docStatus;
        if (options?.loseLockDuringDelete || !tokenMatches || !statusMatches) {
          return Promise.resolve({ data: [], error: null });
        }
        options?.onDeleteDoc?.({ ...filters });
        return Promise.resolve({ data: [{ id: filters.id }], error: null });
      }
      return Promise.resolve({ data: [], error: null });
    };

    const builder: Record<string, unknown> = {
      eq: (col: string, val: string) => {
        filters[col] = val;
        return builder;
      },
      select: () => execute(),
      then: (
        onFulfilled?: (v: unknown) => unknown,
        onRejected?: (r: unknown) => unknown,
      ) => execute().then(onFulfilled, onRejected),
    };
    return builder;
  }

  return {
    getState: () => ({ docStatus, activeToken, startedAt }),
    forceReclaimByOtherWorker: (token = "other-worker-token") => {
      docStatus = "deleting";
      activeToken = token;
      startedAt = new Date().toISOString();
    },
    rpc: (fnName: string, args: Record<string, unknown>) => {
      rpcTrace.push(fnName);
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
      const now = Date.now();
      const leaseSecs = Number(args.p_lease_seconds ?? 180);

      if (fnName === "acquire_application_analysis_lock") {
        const userId = String(args.p_user_id ?? "");
        const token = String(args.p_lock_token ?? "");
        if (!appLock || appLock.expiresAtMs <= now) {
          appLock = {
            userId,
            token,
            expiresAtMs: now + leaseSecs * 1000,
          };
          return Promise.resolve({
            data: [{
              acquired: true,
              expires_at: new Date(appLock.expiresAtMs).toISOString(),
            }],
            error: null,
          });
        }
        return Promise.resolve({
          data: [{
            acquired: false,
            expires_at: new Date(appLock.expiresAtMs).toISOString(),
          }],
          error: null,
        });
      }

      if (fnName === "renew_application_analysis_lock") {
        const userId = String(args.p_user_id ?? "");
        const token = String(args.p_lock_token ?? "");
        if (
          appLock &&
          appLock.userId === userId &&
          appLock.token === token &&
          appLock.expiresAtMs > now
        ) {
          appLock.expiresAtMs = now + leaseSecs * 1000;
          return Promise.resolve({
            data: [{
              valid: true,
              lock_generation: 1,
              expires_at: new Date(appLock.expiresAtMs).toISOString(),
            }],
            error: null,
          });
        }
        return Promise.resolve({
          data: [{ valid: false, lock_generation: null, expires_at: null }],
          error: null,
        });
      }

      if (fnName === "release_application_analysis_lock") {
        const userId = String(args.p_user_id ?? "");
        const token = String(args.p_lock_token ?? "");
        if (
          appLock &&
          appLock.userId === userId &&
          appLock.token === token
        ) {
          appLock = null;
          return Promise.resolve({ data: true, error: null });
        }
        return Promise.resolve({ data: false, error: null });
      }

      if (fnName === "claim_document_extraction_lock") {
        const token = String(args.p_processing_token ?? "");
        // Mirrors migration 0010: permanently reject `deleting` regardless of lease age.
        if (docStatus === "deleting") {
          return Promise.resolve({
            data: [{ claimed: false, processing_generation: 1 }],
            error: null,
          });
        }
        const startedMs = startedAt ? Date.parse(startedAt) : NaN;
        const stale = docStatus === "processing" &&
          Number.isFinite(startedMs) &&
          now - startedMs >= leaseSecs * 1000;

        if (docStatus !== "processing" || stale) {
          docStatus = "processing";
          startedAt = new Date(now).toISOString();
          activeToken = token;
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

      if (fnName === "begin_document_deletion_fenced") {
        const token = String(args.p_deletion_token ?? "");
        const startedMs = startedAt ? Date.parse(startedAt) : NaN;
        const processingStale = docStatus === "processing" &&
          Number.isFinite(startedMs) &&
          now - startedMs >= leaseSecs * 1000;
        const deletingReclaimable = docStatus === "deleting" &&
          (activeToken === null ||
            !Number.isFinite(startedMs) ||
            now - startedMs >= leaseSecs * 1000);

        if (
          (docStatus !== "processing" && docStatus !== "deleting") ||
          processingStale ||
          deletingReclaimable
        ) {
          docStatus = "deleting";
          startedAt = new Date(now).toISOString();
          activeToken = token;
          return Promise.resolve({
            data: [{
              claimed: true,
              current_status: "deleting",
              processing_generation: 1,
            }],
            error: null,
          });
        }
        return Promise.resolve({
          data: [{
            claimed: false,
            current_status: docStatus,
            processing_generation: 1,
          }],
          error: null,
        });
      }

      if (fnName === "renew_document_extraction_lock") {
        const token = String(args.p_processing_token ?? "");
        renewCalls++;
        if (options?.loseLockBeforeStorage && renewCalls === 1) {
          return Promise.resolve({ data: false, error: null });
        }
        const startedMs = startedAt ? Date.parse(startedAt) : NaN;
        const valid = docStatus === "processing" &&
          activeToken === token &&
          Number.isFinite(startedMs) &&
          now - startedMs < leaseSecs * 1000;
        if (valid) {
          startedAt = new Date(now).toISOString();
        }
        return Promise.resolve({ data: valid, error: null });
      }

      if (fnName === "renew_document_deletion_lock") {
        const token = String(args.p_deletion_token ?? "");
        renewCalls++;
        if (options?.loseLockBeforeStorage && renewCalls === 1) {
          return Promise.resolve({ data: false, error: null });
        }
        const startedMs = startedAt ? Date.parse(startedAt) : NaN;
        const valid = docStatus === "deleting" &&
          activeToken === token &&
          Number.isFinite(startedMs) &&
          now - startedMs < leaseSecs * 1000;
        if (valid) {
          startedAt = new Date(now).toISOString();
        }
        return Promise.resolve({ data: valid, error: null });
      }

      if (fnName === "release_document_deletion_lock_fenced") {
        const token = String(args.p_deletion_token ?? "");
        if (docStatus === "deleting" && activeToken === token) {
          // Keeps processing_status = 'deleting' permanently.
          startedAt = null;
          activeToken = null;
          return Promise.resolve({ data: true, error: null });
        }
        return Promise.resolve({ data: false, error: null });
      }

      if (fnName === "complete_document_extraction_fenced") {
        const token = String(args.p_processing_token ?? "");
        if (docStatus !== "processing" || activeToken !== token) {
          return Promise.resolve({
            data: null,
            error: { message: "STALE_EXTRACTION_LOCK", code: "40001" },
          });
        }
        let extId: string | null = null;
        if (args.p_persist_extraction === true) {
          extId = "44444444-4444-4444-8444-444444444444";
          insertedRecords.push({
            document_id: args.p_document_id,
            extracted_data: args.p_extracted_data,
            extraction_model: args.p_extraction_model,
            extraction_status: "succeeded",
          });
        }
        docStatus = String(args.p_next_status ?? "extracted");
        startedAt = null;
        activeToken = null;
        return Promise.resolve({
          data: [{ extraction_result_id: extId }],
          error: null,
        });
      }

      if (fnName === "fail_document_extraction_fenced") {
        const token = String(args.p_processing_token ?? "");
        if (docStatus === "processing" && activeToken === token) {
          docStatus = "failed";
          startedAt = null;
          activeToken = null;
          return Promise.resolve({ data: true, error: null });
        }
        return Promise.resolve({ data: false, error: null });
      }

      return Promise.resolve({ data: null, error: { message: "unknown rpc" } });
    },
    from: (table: string) => ({
      update: (payload: Record<string, unknown>) =>
        makeChain(table, "update", payload),
      delete: () => makeChain(table, "delete"),
    }),
  } as unknown as SupabaseClient & {
    getState: () => {
      docStatus: string;
      activeToken: string | null;
      startedAt: string | null;
    };
    forceReclaimByOtherWorker: (token?: string) => void;
  };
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
      return new Response(new Uint8Array([37, 80, 68, 70, 45]), {
        status: 200,
        headers: {
          "Content-Length": "5",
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
  const deletedDocCalls: Array<{ id: string; userId: string }> = [];
  const authCtx = createMockAuthContext();
  const serviceClient = createMockServiceClient([], {
    onDeleteDoc: (f) => deletedDocCalls.push({ id: f.id, userId: f.user_id }),
  });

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
  assert(
    deletedDocCalls.length === 1 &&
      deletedDocCalls[0].id === VALID_DOC_ID &&
      deletedDocCalls[0].userId === VALID_USER_ID,
    "Expected old DB row deleted via owner-scoped service_role",
  );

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
  const deletedDocCalls: Array<{ id: string; userId: string }> = [];
  const authCtx = createMockAuthContext();
  const serviceClient = createMockServiceClient([], {
    onDeleteDoc: (f) => deletedDocCalls.push({ id: f.id, userId: f.user_id }),
  });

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
    deletedDocCalls.length === 0,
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

Deno.test("DELETE /documents/:id and POST /documents/replace reject documents actively processing with 409", async () => {
  const deletedDocIds: string[] = [];
  let storageDeleteCalled = false;
  const recentStartIso = new Date(Date.now() - 10_000).toISOString();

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
        processing_started_at: recentStartIso,
      },
      [NEW_DOC_ID]: {
        id: NEW_DOC_ID,
        application_id: VALID_APP_ID,
        user_id: VALID_USER_ID,
        original_filename: "passport_v2.pdf",
        storage_path: `${VALID_USER_ID}/${VALID_APP_ID}/passport_v2.pdf`,
        mime_type: "application/pdf",
        file_size: 2048,
        document_type: "unknown",
        processing_status: "uploaded",
        processing_started_at: null,
      },
    },
  });
  const serviceClient = createMockServiceClient([], {
    onDeleteDoc: (f) => deletedDocIds.push(f.id),
  });

  const deleteRes = await handleDocumentsRequest(
    new Request(`http://localhost/functions/v1/documents/${VALID_DOC_ID}`, {
      method: "DELETE",
    }),
    {
      authenticateFn: () => Promise.resolve({ ok: true, context: authCtx }),
      serviceClientFactory: () => serviceClient,
      storageDeleteFn: () => {
        storageDeleteCalled = true;
        return Promise.resolve("deleted");
      },
    },
  );
  assert(deleteRes.status === 409, `Expected 409, got ${deleteRes.status}`);
  assert(
    !storageDeleteCalled && deletedDocIds.length === 0,
    "Must not delete Storage or DB while processing is active",
  );

  const replaceRes = await handleDocumentsRequest(
    new Request("http://localhost/functions/v1/documents/replace", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        oldDocumentId: VALID_DOC_ID,
        newDocumentId: NEW_DOC_ID,
      }),
    }),
    {
      authenticateFn: () => Promise.resolve({ ok: true, context: authCtx }),
      serviceClientFactory: () => serviceClient,
      storageDeleteFn: () => {
        storageDeleteCalled = true;
        return Promise.resolve("deleted");
      },
    },
  );
  assert(replaceRes.status === 409, `Expected 409, got ${replaceRes.status}`);
  assert(
    !storageDeleteCalled && deletedDocIds.length === 0,
    "Must not replace active processing document",
  );
});

Deno.test("documents/extract recovers stale processing lock (>180s) without marking document unreadable", async () => {
  const staleStartedAt = new Date(Date.now() - 240_000).toISOString();
  const authCtx = createMockAuthContext({
    docsById: {
      [VALID_DOC_ID]: {
        id: VALID_DOC_ID,
        application_id: VALID_APP_ID,
        user_id: VALID_USER_ID,
        original_filename: "passport.pdf",
        storage_path: `${VALID_USER_ID}/${VALID_APP_ID}/passport.pdf`,
        mime_type: "application/pdf",
        file_size: 4,
        document_type: "unknown",
        processing_status: "processing",
        processing_started_at: staleStartedAt,
      },
    },
  });
  const inserted: Array<Record<string, unknown>> = [];
  const serviceClient = createMockServiceClient(inserted, {
    initialProcessingStatus: "processing",
    initialStartedAt: staleStartedAt,
  });

  const mockFetch: typeof fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input.toString();
    if (url === "https://storage.local/signed-doc") {
      return new Response(new Uint8Array([37, 80, 68, 70, 45]), {
        status: 200,
        headers: { "Content-Length": "5", "Content-Type": "application/pdf" },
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
          uri: "https://generativelanguage.googleapis.com/v1beta/files/temp2",
          name: "files/temp2",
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
                    documentType: "passport",
                    confidence: 0.95,
                    qualityStatus: "ok",
                    qualityIssues: [],
                    extractedFields: { applicantName: "Alex Rivera" },
                  }),
                },
              ],
            },
          },
        ],
      });
    }
    return new Response(null, { status: 200 });
  };

  const res = await handleDocumentsRequest(
    new Request("http://localhost/functions/v1/documents/extract", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ documentId: VALID_DOC_ID }),
    }),
    {
      authenticateFn: () => Promise.resolve({ ok: true, context: authCtx }),
      serviceClientFactory: () => serviceClient,
      fetchFn: mockFetch,
      gemini: {
        fetchFn: mockFetch,
        apiKey: "test-gemini-key",
        model: "gemini-3.5-flash-lite",
      },
    },
  );

  assert(res.status === 200, `Expected 200 recovery, got ${res.status}`);
  const body = await res.json();
  assert(
    body.processingStatus === "extracted",
    "Expected recovered extraction",
  );
  assert(inserted.length === 1, "Expected recovered extraction_results row");
});

Deno.test("documents/extract returns retryable 409 EXTRACTION_LOCK_LOST when stale worker loses lock mid-extraction", async () => {
  const authCtx = createMockAuthContext();
  const fencedServiceClient = {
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
      if (fnName === "claim_document_extraction_lock") {
        return Promise.resolve({
          data: [{ claimed: true, processing_generation: 1 }],
          error: null,
        });
      }
      if (fnName === "renew_document_extraction_lock") {
        // Simulates another worker reclaiming the lease before completion.
        return Promise.resolve({ data: false, error: null });
      }
      return Promise.resolve({ data: false, error: null });
    },
  } as unknown as SupabaseClient;

  const mockFetch: typeof fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input.toString();
    if (url === "https://storage.local/signed-doc") {
      return new Response(new Uint8Array([37, 80, 68, 70, 45]), {
        status: 200,
        headers: { "Content-Length": "5", "Content-Type": "application/pdf" },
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
          uri: "https://generativelanguage.googleapis.com/v1beta/files/temp3",
          name: "files/temp3",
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
                    documentType: "passport",
                    confidence: 0.95,
                    qualityStatus: "ok",
                    qualityIssues: [],
                    extractedFields: { applicantName: "Alex Rivera" },
                  }),
                },
              ],
            },
          },
        ],
      });
    }
    return new Response(null, { status: 200 });
  };

  const res = await handleDocumentsRequest(
    new Request("http://localhost/functions/v1/documents/extract", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ documentId: VALID_DOC_ID }),
    }),
    {
      authenticateFn: () => Promise.resolve({ ok: true, context: authCtx }),
      serviceClientFactory: () => fencedServiceClient,
      fetchFn: mockFetch,
      gemini: {
        fetchFn: mockFetch,
        apiKey: "test-gemini-key",
        model: "gemini-3.5-flash-lite",
      },
    },
  );

  assert(res.status === 409, `Expected 409, got ${res.status}`);
  const body = await res.json();
  assert(
    body.error.code === "EXTRACTION_LOCK_LOST",
    `Expected EXTRACTION_LOCK_LOST, got ${body.error.code}`,
  );
  assert(body.error.details?.retryable === true, "Expected retryable: true");
});

Deno.test("DELETE /documents/:id and POST /documents/replace deny cross-user documents without deleting Storage or DB (BH-01)", async () => {
  const deletedDocCalls: Array<{ id: string; userId: string }> = [];
  let storageDeleteCalled = false;
  const serviceClient = createMockServiceClient([], {
    onDeleteDoc: (f) => deletedDocCalls.push({ id: f.id, userId: f.user_id }),
  });

  const emptyDocsCtx = createMockAuthContext({ docsById: {} });
  const deleteRes = await handleDocumentsRequest(
    new Request(`http://localhost/functions/v1/documents/${VALID_DOC_ID}`, {
      method: "DELETE",
    }),
    {
      authenticateFn: () =>
        Promise.resolve({ ok: true, context: emptyDocsCtx }),
      serviceClientFactory: () => serviceClient,
      storageDeleteFn: () => {
        storageDeleteCalled = true;
        return Promise.resolve("deleted");
      },
    },
  );
  assert(deleteRes.status === 404, `Expected 404, got ${deleteRes.status}`);
  assert(
    !storageDeleteCalled && deletedDocCalls.length === 0,
    "Cross-user DELETE must not touch Storage or service_role DB delete",
  );

  const partialOwnedCtx = createMockAuthContext({
    docsById: {
      [VALID_DOC_ID]: {
        id: VALID_DOC_ID,
        application_id: VALID_APP_ID,
        user_id: VALID_USER_ID,
        original_filename: "own.pdf",
        storage_path: `${VALID_USER_ID}/${VALID_APP_ID}/own.pdf`,
        mime_type: "application/pdf",
        file_size: 1024,
        document_type: "passport",
        processing_status: "extracted",
      },
    },
  });
  const replaceUnownedNewRes = await handleDocumentsRequest(
    new Request("http://localhost/functions/v1/documents/replace", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        oldDocumentId: VALID_DOC_ID,
        newDocumentId: NEW_DOC_ID,
      }),
    }),
    {
      authenticateFn: () =>
        Promise.resolve({ ok: true, context: partialOwnedCtx }),
      serviceClientFactory: () => serviceClient,
      storageDeleteFn: () => {
        storageDeleteCalled = true;
        return Promise.resolve("deleted");
      },
    },
  );
  assert(
    replaceUnownedNewRes.status === 404,
    `Expected 404 when newDocumentId is unowned, got ${replaceUnownedNewRes.status}`,
  );
  assert(
    !storageDeleteCalled && deletedDocCalls.length === 0,
    "Cross-user replace must not delete old document or Storage object",
  );
});

Deno.test("DELETE /documents/:id succeeds for owner strictly via owner-scoped service_role delete (BH-01)", async () => {
  const deletedDocCalls: Array<{ id: string; userId: string }> = [];
  const authCtx = createMockAuthContext();
  const serviceClient = createMockServiceClient([], {
    onDeleteDoc: (f) => deletedDocCalls.push({ id: f.id, userId: f.user_id }),
  });

  const res = await handleDocumentsRequest(
    new Request(`http://localhost/functions/v1/documents/${VALID_DOC_ID}`, {
      method: "DELETE",
    }),
    {
      authenticateFn: () => Promise.resolve({ ok: true, context: authCtx }),
      serviceClientFactory: () => serviceClient,
      storageDeleteFn: () => Promise.resolve("deleted"),
    },
  );

  assert(res.status === 200, `Expected 200, got ${res.status}`);
  const body = await res.json();
  assert(body.deletedDocumentId === VALID_DOC_ID, "Expected deletedDocumentId");
  assert(
    deletedDocCalls.length === 1 &&
      deletedDocCalls[0].id === VALID_DOC_ID &&
      deletedDocCalls[0].userId === VALID_USER_ID,
    "Expected owner-scoped service_role delete",
  );
});

Deno.test("POST /documents/replace denies unowned oldDocumentId with owned newDocumentId (BH-01)", async () => {
  const deletedDocCalls: Array<{ id: string; userId: string }> = [];
  let storageDeleteCalled = false;
  const serviceClient = createMockServiceClient([], {
    onDeleteDoc: (f) => deletedDocCalls.push({ id: f.id, userId: f.user_id }),
  });

  const onlyNewOwnedCtx = createMockAuthContext({
    docsById: {
      [NEW_DOC_ID]: {
        id: NEW_DOC_ID,
        application_id: VALID_APP_ID,
        user_id: VALID_USER_ID,
        original_filename: "new.pdf",
        storage_path: `${VALID_USER_ID}/${VALID_APP_ID}/new.pdf`,
        mime_type: "application/pdf",
        file_size: 1024,
        document_type: "unknown",
        processing_status: "uploaded",
      },
    },
  });

  const res = await handleDocumentsRequest(
    new Request("http://localhost/functions/v1/documents/replace", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        oldDocumentId: VALID_DOC_ID,
        newDocumentId: NEW_DOC_ID,
      }),
    }),
    {
      authenticateFn: () =>
        Promise.resolve({ ok: true, context: onlyNewOwnedCtx }),
      serviceClientFactory: () => serviceClient,
      storageDeleteFn: () => {
        storageDeleteCalled = true;
        return Promise.resolve("deleted");
      },
    },
  );
  assert(res.status === 404, `Expected 404, got ${res.status}`);
  assert(
    !storageDeleteCalled && deletedDocCalls.length === 0,
    "Unowned oldDocumentId must not touch Storage or DB",
  );
});

Deno.test("POST /documents/replace preserves old doc in deleting state and releases lease on definitive Storage failure (BH-01 0010)", async () => {
  const deletedDocCalls: Array<{ id: string; userId: string }> = [];
  const authCtx = createMockAuthContext();
  const serviceClient = createMockServiceClient([], {
    onDeleteDoc: (f) => deletedDocCalls.push({ id: f.id, userId: f.user_id }),
  });

  const res = await handleDocumentsRequest(
    new Request("http://localhost/functions/v1/documents/replace", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        oldDocumentId: VALID_DOC_ID,
        newDocumentId: NEW_DOC_ID,
      }),
    }),
    {
      authenticateFn: () => Promise.resolve({ ok: true, context: authCtx }),
      serviceClientFactory: () => serviceClient,
      storageDeleteFn: () => Promise.resolve("failed"),
    },
  );

  assert(res.status === 503, `Expected 503, got ${res.status}`);
  assert(deletedDocCalls.length === 0, "Old DB row must be preserved");
  const state = serviceClient.getState();
  assert(
    state.docStatus === "deleting" && state.activeToken === null,
    "Expected lease cleared while keeping document permanently in deleting state",
  );
});

Deno.test("DELETE /documents/:id blocks concurrent extraction during Storage cleanup and recovers on DB failure/retry (BH-01 E1/E2/0010)", async () => {
  const authCtx = createMockAuthContext();

  // 1. Concurrent extraction attempting to claim during DELETE's Storage call is blocked with 409.
  {
    const deletedDocCalls: Array<{ id: string; userId: string }> = [];
    const serviceClient = createMockServiceClient([], {
      onDeleteDoc: (f) => deletedDocCalls.push({ id: f.id, userId: f.user_id }),
    });

    let concurrentExtractStatus = 0;
    const deleteRes = await handleDocumentsRequest(
      new Request(`http://localhost/functions/v1/documents/${VALID_DOC_ID}`, {
        method: "DELETE",
      }),
      {
        authenticateFn: () => Promise.resolve({ ok: true, context: authCtx }),
        serviceClientFactory: () => serviceClient,
        storageDeleteFn: async () => {
          const extractRes = await handleDocumentsRequest(
            new Request("http://localhost/functions/v1/documents/extract", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ documentId: VALID_DOC_ID }),
            }),
            {
              authenticateFn: () =>
                Promise.resolve({ ok: true, context: authCtx }),
              serviceClientFactory: () => serviceClient,
            },
          );
          concurrentExtractStatus = extractRes.status;
          return "deleted";
        },
      },
    );

    assert(
      concurrentExtractStatus === 409,
      `Expected concurrent extraction blocked with 409, got ${concurrentExtractStatus}`,
    );
    assert(
      deleteRes.status === 200 && deletedDocCalls.length === 1,
      "Deletion holding lease should finish cleanly",
    );
  }

  // 2. Race between initial read and claim RPC (extraction claimed first) returns 409 without touching Storage.
  {
    let storageDeleteCalled = false;
    const serviceClient = createMockServiceClient([], {
      initialProcessingStatus: "processing",
      initialStartedAt: new Date().toISOString(),
    });

    const deleteRes = await handleDocumentsRequest(
      new Request(`http://localhost/functions/v1/documents/${VALID_DOC_ID}`, {
        method: "DELETE",
      }),
      {
        authenticateFn: () => Promise.resolve({ ok: true, context: authCtx }),
        serviceClientFactory: () => serviceClient,
        storageDeleteFn: () => {
          storageDeleteCalled = true;
          return Promise.resolve("deleted");
        },
      },
    );

    assert(
      deleteRes.status === 409 && !storageDeleteCalled,
      "Atomic claim failure must return 409 without touching Storage",
    );
    const body = await deleteRes.json();
    assert(
      body.error.code === "EXTRACTION_IN_PROGRESS",
      "Expected EXTRACTION_IN_PROGRESS",
    );
  }

  // 3. Stale deletion worker losing lock during Storage cleanup returns 409 DELETION_LOCK_LOST without deleting DB row.
  {
    const deletedDocCalls: Array<{ id: string; userId: string }> = [];
    const serviceClient = createMockServiceClient([], {
      onDeleteDoc: (f) => deletedDocCalls.push({ id: f.id, userId: f.user_id }),
    });

    const deleteRes = await handleDocumentsRequest(
      new Request(`http://localhost/functions/v1/documents/${VALID_DOC_ID}`, {
        method: "DELETE",
      }),
      {
        authenticateFn: () => Promise.resolve({ ok: true, context: authCtx }),
        serviceClientFactory: () => serviceClient,
        storageDeleteFn: () => {
          serviceClient.forceReclaimByOtherWorker("newer-deletion-token");
          return Promise.resolve("deleted");
        },
      },
    );

    assert(
      deleteRes.status === 409 && deletedDocCalls.length === 0,
      "Expired deletion worker must abort with 409 without deleting reclaimed row",
    );
    const body = await deleteRes.json();
    assert(
      body.error.code === "DELETION_LOCK_LOST",
      `Expected DELETION_LOCK_LOST, got ${body.error.code}`,
    );
    assert(
      serviceClient.getState().activeToken === "newer-deletion-token",
      "New worker's token must remain untouched",
    );
  }

  // 4. Pre-Storage verification_runs & applications update errors abort before Storage, clear lease, and stay in deleting.
  for (const failureFlag of ["failInvalidateRuns", "failAppUpdate"] as const) {
    let storageDeleteCalled = false;
    const serviceClient = createMockServiceClient([], {
      [failureFlag]: true,
    });

    const res = await handleDocumentsRequest(
      new Request(`http://localhost/functions/v1/documents/${VALID_DOC_ID}`, {
        method: "DELETE",
      }),
      {
        authenticateFn: () => Promise.resolve({ ok: true, context: authCtx }),
        serviceClientFactory: () => serviceClient,
        storageDeleteFn: () => {
          storageDeleteCalled = true;
          return Promise.resolve("deleted");
        },
      },
    );

    assert(
      res.status === 500 && !storageDeleteCalled,
      `${failureFlag} must return 500 without deleting Storage`,
    );
    const state = serviceClient.getState();
    assert(
      state.docStatus === "deleting" && state.activeToken === null,
      `${failureFlag} must clear lease while remaining permanently in deleting`,
    );
  }

  // 5. Storage succeeds while documents.delete() fails (500) -> keeps deleting & clears token; retry with already_missing succeeds (200).
  {
    const failingServiceClient = createMockServiceClient([], {
      failDeleteDoc: true,
    });
    const firstRes = await handleDocumentsRequest(
      new Request(`http://localhost/functions/v1/documents/${VALID_DOC_ID}`, {
        method: "DELETE",
      }),
      {
        authenticateFn: () => Promise.resolve({ ok: true, context: authCtx }),
        serviceClientFactory: () => failingServiceClient,
        storageDeleteFn: () => Promise.resolve("deleted"),
      },
    );
    assert(firstRes.status === 500, `Expected 500, got ${firstRes.status}`);
    const afterFailState = failingServiceClient.getState();
    assert(
      afterFailState.docStatus === "deleting" &&
        afterFailState.activeToken === null,
      "Failed delete must keep deleting state and clear token for retry",
    );

    const retryDeleted: Array<{ id: string; userId: string }> = [];
    const retryServiceClient = createMockServiceClient([], {
      initialProcessingStatus: afterFailState.docStatus,
      initialToken: afterFailState.activeToken,
      onDeleteDoc: (f) => retryDeleted.push({ id: f.id, userId: f.user_id }),
    });
    const retryRes = await handleDocumentsRequest(
      new Request(`http://localhost/functions/v1/documents/${VALID_DOC_ID}`, {
        method: "DELETE",
      }),
      {
        authenticateFn: () => Promise.resolve({ ok: true, context: authCtx }),
        serviceClientFactory: () => retryServiceClient,
        storageDeleteFn: () => Promise.resolve("already_missing"),
      },
    );
    assert(
      retryRes.status === 200,
      `Expected 200 on retry, got ${retryRes.status}`,
    );
    const retryBody = await retryRes.json();
    assert(
      retryBody.storageCleanupStatus === "already_missing" &&
        retryDeleted.length === 1,
      "Retry should delete DB row idempotently after already_missing Storage result",
    );
  }
});

Deno.test("DELETE /documents/:id returns 409 DELETION_LOCK_LOST when beforeRetry renewal fails during Storage retries", async () => {
  const authCtx = createMockAuthContext();
  const deletedDocCalls: Array<{ id: string; userId: string }> = [];
  const serviceClient = createMockServiceClient([], {
    onDeleteDoc: (f) => deletedDocCalls.push({ id: f.id, userId: f.user_id }),
  });

  const res = await handleDocumentsRequest(
    new Request(`http://localhost/functions/v1/documents/${VALID_DOC_ID}`, {
      method: "DELETE",
    }),
    {
      authenticateFn: () => Promise.resolve({ ok: true, context: authCtx }),
      serviceClientFactory: () => serviceClient,
      storageDeleteFn: async (_supabase, _path, _maxAttempts, options) => {
        serviceClient.forceReclaimByOtherWorker("newer-worker-token");
        const stillOwned = await options?.beforeRetry?.();
        if (!stillOwned) {
          return "lock_lost";
        }
        return "deleted";
      },
    },
  );

  assert(res.status === 409, `Expected 409, got ${res.status}`);
  const body = await res.json();
  assert(
    body.error.code === "DELETION_LOCK_LOST",
    `Expected DELETION_LOCK_LOST, got ${body.error.code}`,
  );
  assert(body.error.details?.retryable === true, "Expected retryable: true");
  assert(deletedDocCalls.length === 0, "Must not delete reclaimed document");
  assert(
    serviceClient.getState().activeToken === "newer-worker-token",
    "Must leave newer worker lock untouched",
  );
});

Deno.test("DELETE /documents/:id keeps deleting and clears token when extraction_results recovery update fails after delete error", async () => {
  const authCtx = createMockAuthContext();
  const serviceClient = createMockServiceClient([], {
    failDeleteDoc: true,
    failExtractionResultsUpdate: true,
  });

  const res = await handleDocumentsRequest(
    new Request(`http://localhost/functions/v1/documents/${VALID_DOC_ID}`, {
      method: "DELETE",
    }),
    {
      authenticateFn: () => Promise.resolve({ ok: true, context: authCtx }),
      serviceClientFactory: () => serviceClient,
      storageDeleteFn: () => Promise.resolve("deleted"),
    },
  );

  assert(res.status === 500, `Expected 500, got ${res.status}`);
  const state = serviceClient.getState();
  assert(
    state.docStatus === "deleting" && state.activeToken === null,
    "Lock must still be cleared while keeping deleting state even when extraction_results recovery update fails",
  );
});

Deno.test("BH-01 0010: durable deleting state permanently blocks extraction, concurrent DELETE, and ambiguous timeout recovery", async () => {
  const authCtx = createMockAuthContext();

  // A. Ambiguous Storage outcome keeps deleting + active lease token held and returns 503 STORAGE_CLEANUP_PENDING.
  const serviceClient = createMockServiceClient([]);
  const ambiguousRes = await handleDocumentsRequest(
    new Request(`http://localhost/functions/v1/documents/${VALID_DOC_ID}`, {
      method: "DELETE",
    }),
    {
      authenticateFn: () => Promise.resolve({ ok: true, context: authCtx }),
      serviceClientFactory: () => serviceClient,
      storageDeleteFn: () => Promise.resolve("ambiguous"),
    },
  );
  assert(
    ambiguousRes.status === 503,
    `Expected 503 STORAGE_CLEANUP_PENDING, got ${ambiguousRes.status}`,
  );
  const ambiguousBody = await ambiguousRes.json();
  assert(
    ambiguousBody.error.code === "STORAGE_CLEANUP_PENDING",
    `Expected STORAGE_CLEANUP_PENDING, got ${ambiguousBody.error.code}`,
  );
  assert(
    ambiguousBody.error.details?.retryable === true,
    "Expected retryable: true",
  );
  const afterAmbiguous = serviceClient.getState();
  assert(
    afterAmbiguous.docStatus === "deleting" &&
      afterAmbiguous.activeToken !== null,
    "Ambiguous outcome MUST keep both deleting status and active lease token",
  );

  // B. Simultaneous DELETE while lease is active returns 409 DELETION_IN_PROGRESS without overwriting token.
  const concurrentDelRes = await handleDocumentsRequest(
    new Request(`http://localhost/functions/v1/documents/${VALID_DOC_ID}`, {
      method: "DELETE",
    }),
    {
      authenticateFn: () => Promise.resolve({ ok: true, context: authCtx }),
      serviceClientFactory: () => serviceClient,
      storageDeleteFn: () => Promise.resolve("deleted"),
    },
  );
  assert(
    concurrentDelRes.status === 409,
    `Expected 409 DELETION_IN_PROGRESS, got ${concurrentDelRes.status}`,
  );
  const concurrentDelBody = await concurrentDelRes.json();
  assert(
    concurrentDelBody.error.code === "DELETION_IN_PROGRESS",
    `Expected DELETION_IN_PROGRESS, got ${concurrentDelBody.error.code}`,
  );
  assert(
    serviceClient.getState().activeToken === afterAmbiguous.activeToken,
    "Concurrent DELETE must not disturb existing deletion token",
  );

  // C. Extraction claim permanently rejects deleting even after >180s stale age.
  const staleDeletingCtx = createMockAuthContext({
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
        processing_status: "deleting",
        processing_started_at: new Date(Date.now() - 600_000).toISOString(),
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
        processing_started_at: null,
      },
    },
  });
  let geminiCalled = false;
  const extractDeletingRes = await handleDocumentsRequest(
    new Request("http://localhost/functions/v1/documents/extract", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ documentId: VALID_DOC_ID }),
    }),
    {
      authenticateFn: () =>
        Promise.resolve({ ok: true, context: staleDeletingCtx }),
      serviceClientFactory: () => serviceClient,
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
    extractDeletingRes.status === 409 && !geminiCalled,
    `Expected 409 DOCUMENT_DELETING without Gemini call, got ${extractDeletingRes.status}`,
  );
  const extractDeletingBody = await extractDeletingRes.json();
  assert(
    extractDeletingBody.error.code === "DOCUMENT_DELETING",
    `Expected DOCUMENT_DELETING, got ${extractDeletingBody.error.code}`,
  );

  // D. Classify on deleting doc also rejects with 409 DOCUMENT_DELETING.
  const classifyDeletingRes = await handleDocumentsRequest(
    new Request("http://localhost/functions/v1/documents/classify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ documentId: VALID_DOC_ID }),
    }),
    {
      authenticateFn: () =>
        Promise.resolve({ ok: true, context: staleDeletingCtx }),
      serviceClientFactory: () => serviceClient,
    },
  );
  assert(
    classifyDeletingRes.status === 409,
    `Expected 409 DOCUMENT_DELETING on classify, got ${classifyDeletingRes.status}`,
  );

  // E. Replace rejects newDocumentId in deleting state with 409 DOCUMENT_DELETING.
  const replaceDeletingNewCtx = createMockAuthContext({
    docsById: {
      [VALID_DOC_ID]: {
        id: VALID_DOC_ID,
        application_id: VALID_APP_ID,
        user_id: VALID_USER_ID,
        original_filename: "old.pdf",
        storage_path: `${VALID_USER_ID}/${VALID_APP_ID}/old.pdf`,
        mime_type: "application/pdf",
        file_size: 2048,
        document_type: "passport",
        processing_status: "extracted",
      },
      [NEW_DOC_ID]: {
        id: NEW_DOC_ID,
        application_id: VALID_APP_ID,
        user_id: VALID_USER_ID,
        original_filename: "deleting_new.pdf",
        storage_path: `${VALID_USER_ID}/${VALID_APP_ID}/deleting_new.pdf`,
        mime_type: "application/pdf",
        file_size: 2048,
        document_type: "passport",
        processing_status: "deleting",
      },
    },
  });
  const replaceNewDeletingRes = await handleDocumentsRequest(
    new Request("http://localhost/functions/v1/documents/replace", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        oldDocumentId: VALID_DOC_ID,
        newDocumentId: NEW_DOC_ID,
      }),
    }),
    {
      authenticateFn: () =>
        Promise.resolve({ ok: true, context: replaceDeletingNewCtx }),
      serviceClientFactory: () => serviceClient,
    },
  );
  assert(
    replaceNewDeletingRes.status === 409,
    `Expected 409 DOCUMENT_DELETING for deleting newDocumentId, got ${replaceNewDeletingRes.status}`,
  );

  // F. Retrying DELETE after ambiguous lease expires reclaims deleting doc and deletes DB row on already_missing.
  const retryDeleted: Array<{ id: string; userId: string }> = [];
  const expiredAmbiguousClient = createMockServiceClient([], {
    initialProcessingStatus: "deleting",
    initialToken: afterAmbiguous.activeToken,
    initialStartedAt: new Date(Date.now() - 240_000).toISOString(),
    onDeleteDoc: (f) => retryDeleted.push({ id: f.id, userId: f.user_id }),
  });
  const retryRes = await handleDocumentsRequest(
    new Request(`http://localhost/functions/v1/documents/${VALID_DOC_ID}`, {
      method: "DELETE",
    }),
    {
      authenticateFn: () => Promise.resolve({ ok: true, context: authCtx }),
      serviceClientFactory: () => expiredAmbiguousClient,
      storageDeleteFn: () => Promise.resolve("already_missing"),
    },
  );
  assert(
    retryRes.status === 200 && retryDeleted.length === 1,
    `Expected retry DELETE to recover and delete DB row, got ${retryRes.status}`,
  );
});

Deno.test("BH-02: documents classify/extract enforce rate limit before lock/Gemini; DELETE is never rate-limited", async () => {
  const authCtx = createMockAuthContext();
  let rpcCalls: string[] = [];
  let geminiCalled = false;

  const rateLimitedServiceClient = {
    rpc: (fnName: string) => {
      rpcCalls.push(fnName);
      if (fnName === "consume_gemini_rate_limits") {
        return Promise.resolve({
          data: [{
            allowed: false,
            blocked_bucket: "gemini_extract",
            current_count: 10,
            retry_after_seconds: 42,
          }],
          error: null,
        });
      }
      return Promise.resolve({ data: null, error: { message: "unexpected" } });
    },
  } as unknown as SupabaseClient;

  const extractRes = await handleDocumentsRequest(
    new Request("http://localhost/functions/v1/documents/extract", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ documentId: VALID_DOC_ID }),
    }),
    {
      authenticateFn: () => Promise.resolve({ ok: true, context: authCtx }),
      serviceClientFactory: () => rateLimitedServiceClient,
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
    extractRes.status === 429 && !geminiCalled,
    `Expected 429 before Gemini on extract, got ${extractRes.status}`,
  );
  assert(
    extractRes.headers.get("Retry-After") === "42",
    "Expected Retry-After: 42",
  );
  assert(
    rpcCalls.length === 1 && rpcCalls[0] === "consume_gemini_rate_limits",
    "Must not claim extraction lock when rate-limited",
  );

  rpcCalls = [];
  const deleteServiceClient = createMockServiceClient([]);
  const wrappedDeleteClient = {
    from: deleteServiceClient.from.bind(deleteServiceClient),
    rpc: (fnName: string, args?: Record<string, unknown>) => {
      rpcCalls.push(fnName);
      return deleteServiceClient.rpc(fnName, args);
    },
  } as unknown as SupabaseClient;
  const delRes = await handleDocumentsRequest(
    new Request(`http://localhost/functions/v1/documents/${VALID_DOC_ID}`, {
      method: "DELETE",
    }),
    {
      authenticateFn: () => Promise.resolve({ ok: true, context: authCtx }),
      serviceClientFactory: () => wrappedDeleteClient,
      storageDeleteFn: () => Promise.resolve("deleted"),
    },
  );
  assert(delRes.status === 200, `Expected DELETE 200, got ${delRes.status}`);
  assert(
    !rpcCalls.includes("consume_gemini_rate_limits"),
    "DELETE must never be rate-limited",
  );
});

Deno.test("BH-03: DELETE and REPLACE coordinate with application analysis lock in deadlock-free order", async () => {
  const authCtx = createMockAuthContext();

  // 1. DELETE vs active ANALYZE lock -> 409 ANALYSIS_IN_PROGRESS without touching doc or Storage.
  {
    const serviceClient = createMockServiceClient([]);
    let storageCalled = false;
    await serviceClient.rpc("acquire_application_analysis_lock", {
      p_application_id: VALID_APP_ID,
      p_user_id: VALID_USER_ID,
      p_lock_token: "active-analyze-token",
      p_lease_seconds: 180,
    });

    const delRes = await handleDocumentsRequest(
      new Request(`http://localhost/functions/v1/documents/${VALID_DOC_ID}`, {
        method: "DELETE",
      }),
      {
        authenticateFn: () => Promise.resolve({ ok: true, context: authCtx }),
        serviceClientFactory: () => serviceClient,
        storageDeleteFn: () => {
          storageCalled = true;
          return Promise.resolve("deleted");
        },
      },
    );
    assert(
      delRes.status === 409 && !storageCalled,
      `Expected DELETE blocked by active analysis (409), got ${delRes.status}`,
    );
    const delBody = await delRes.json();
    assert(
      delBody.error.code === "ANALYSIS_IN_PROGRESS" &&
        delBody.error.details?.retryable === true,
      `Expected retryable ANALYSIS_IN_PROGRESS, got ${delBody.error.code}`,
    );
    assert(
      serviceClient.getState().docStatus === "uploaded",
      "Document must NOT enter deleting state while analysis holds the lock",
    );

    // 2. REPLACE vs active ANALYZE lock -> 409 ANALYSIS_IN_PROGRESS without touching doc or Storage.
    const replaceRes = await handleDocumentsRequest(
      new Request("http://localhost/functions/v1/documents/replace", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          oldDocumentId: VALID_DOC_ID,
          newDocumentId: NEW_DOC_ID,
        }),
      }),
      {
        authenticateFn: () => Promise.resolve({ ok: true, context: authCtx }),
        serviceClientFactory: () => serviceClient,
        storageDeleteFn: () => {
          storageCalled = true;
          return Promise.resolve("deleted");
        },
      },
    );
    assert(
      replaceRes.status === 409 && !storageCalled,
      `Expected REPLACE blocked by active analysis (409), got ${replaceRes.status}`,
    );
    const replaceBody = await replaceRes.json();
    assert(
      replaceBody.error.code === "ANALYSIS_IN_PROGRESS" &&
        replaceBody.error.details?.retryable === true,
      "Expected retryable ANALYSIS_IN_PROGRESS on replace",
    );
  }

  // 3. Analysis starting during DELETE is rejected (appLock held), and lock order is strictly appLock -> docLock.
  {
    const serviceClient = createMockServiceClient([]);
    const observedOrder: string[] = [];
    let analyzeAcquiredDuringDelete = true;
    const wrappedClient = {
      from: serviceClient.from.bind(serviceClient),
      rpc: (fnName: string, args?: Record<string, unknown>) => {
        observedOrder.push(fnName);
        return serviceClient.rpc(fnName, args);
      },
    } as unknown as SupabaseClient;

    const delRes = await handleDocumentsRequest(
      new Request(`http://localhost/functions/v1/documents/${VALID_DOC_ID}`, {
        method: "DELETE",
      }),
      {
        authenticateFn: () => Promise.resolve({ ok: true, context: authCtx }),
        serviceClientFactory: () => wrappedClient,
        storageDeleteFn: async () => {
          const { data } = await serviceClient.rpc(
            "acquire_application_analysis_lock",
            {
              p_application_id: VALID_APP_ID,
              p_user_id: VALID_USER_ID,
              p_lock_token: "concurrent-analyze-token",
              p_lease_seconds: 180,
            },
          );
          const row = (Array.isArray(data) ? data[0] : data) as
            | { acquired?: boolean }
            | undefined;
          analyzeAcquiredDuringDelete = row?.acquired === true;
          return "deleted";
        },
      },
    );

    assert(delRes.status === 200, `Expected DELETE 200, got ${delRes.status}`);
    assert(
      !analyzeAcquiredDuringDelete,
      "Analysis MUST NOT acquire application lock while DELETE is active",
    );
    const appIdx = observedOrder.indexOf("acquire_application_analysis_lock");
    const docIdx = observedOrder.indexOf("begin_document_deletion_fenced");
    const relIdx = observedOrder.lastIndexOf(
      "release_application_analysis_lock",
    );
    assert(
      appIdx >= 0 && docIdx > appIdx && relIdx > docIdx,
      `Invalid lock order: ${observedOrder.join(" -> ")}`,
    );
  }
});

Deno.test("BH-06: documents/extract rejects spoofed MIME signature with 415 before calling Gemini", async () => {
  const authCtx = createMockAuthContext();
  const serviceClient = createMockServiceClient([]);
  let geminiCalled = false;

  const mockFetch: typeof fetch = (input) => {
    const url = typeof input === "string" ? input : input.toString();
    if (url === "https://storage.local/signed-doc") {
      return Promise.resolve(
        new Response(new TextEncoder().encode("<html>not a pdf</html>"), {
          status: 200,
          headers: {
            "Content-Length": "22",
            "Content-Type": "application/pdf",
          },
        }),
      );
    }
    geminiCalled = true;
    return Promise.reject(
      new Error("Gemini must not be called on spoofed file"),
    );
  };

  const res = await handleDocumentsRequest(
    new Request("http://localhost/functions/v1/documents/extract", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ documentId: VALID_DOC_ID }),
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
    },
  );

  assert(
    res.status === 415,
    `Expected 415 UNSUPPORTED_MEDIA_TYPE, got ${res.status}`,
  );
  assert(!geminiCalled, "Gemini must NOT be called for spoofed document");
  const body = await res.json();
  assert(
    body.error.code === "UNSUPPORTED_MEDIA_TYPE",
    `Expected UNSUPPORTED_MEDIA_TYPE, got ${body.error.code}`,
  );
  const state = serviceClient.getState();
  assert(
    state.activeToken === null,
    "Processing lease must be safely released on signature rejection",
  );
});
