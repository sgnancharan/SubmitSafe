import type { SupabaseClient, User } from "@supabase/supabase-js";
import type { AuthenticatedContext } from "./auth.ts";
import {
  processOwnedDocument,
  StaleExtractionLockError,
} from "./extraction_pipeline.ts";

function assert(condition: boolean, message: string): asserts condition {
  if (!condition) {
    throw new Error(message);
  }
}

const DOC_ID = "11111111-1111-4111-8111-111111111111";
const APP_ID = "22222222-2222-4222-8222-222222222222";
const USER_ID = "33333333-3333-4333-8333-333333333333";

function createSimulatedExtractionStore(nowMs: () => number) {
  const docState = {
    id: DOC_ID,
    application_id: APP_ID,
    user_id: USER_ID,
    original_filename: "passport.pdf",
    storage_path: `${USER_ID}/${APP_ID}/passport.pdf`,
    mime_type: "application/pdf",
    file_size: 4,
    document_type: "unknown",
    processing_status: "uploaded",
    processing_started_at: null as string | null,
    processing_token: null as string | null,
    processing_generation: 0,
  };

  const extractions: Array<{
    id: string;
    document_id: string;
    extracted_data: Record<string, unknown>;
    extraction_model: string;
  }> = [];

  const authCtx: AuthenticatedContext = {
    user: { id: USER_ID } as User,
    userId: USER_ID,
    accessToken: "jwt",
    supabase: {
      from: (table: string) => {
        if (table === "documents") {
          return {
            select: () => ({
              eq: () => ({
                eq: () => ({
                  maybeSingle: () =>
                    Promise.resolve({ data: { ...docState }, error: null }),
                }),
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
              data: { signedUrl: "https://storage.local/doc" },
              error: null,
            }),
        }),
      },
    } as unknown as SupabaseClient,
  };

  const serviceClient = {
    rpc: (fnName: string, args: Record<string, unknown>) => {
      const token = String(args.p_processing_token ?? "");
      const now = nowMs();

      if (fnName === "claim_document_extraction_lock") {
        const leaseSecs = Number(args.p_lease_seconds ?? 180);
        const startedMs = docState.processing_started_at
          ? Date.parse(docState.processing_started_at)
          : NaN;
        const stale = docState.processing_status === "processing" &&
          Number.isFinite(startedMs) &&
          now - startedMs >= leaseSecs * 1000;

        if (docState.processing_status !== "processing" || stale) {
          docState.processing_status = "processing";
          docState.processing_started_at = new Date(now).toISOString();
          docState.processing_token = token;
          docState.processing_generation += 1;
          return Promise.resolve({
            data: [
              {
                claimed: true,
                processing_generation: docState.processing_generation,
                processing_started_at: docState.processing_started_at,
              },
            ],
            error: null,
          });
        }
        return Promise.resolve({
          data: [
            {
              claimed: false,
              processing_generation: docState.processing_generation,
              processing_started_at: docState.processing_started_at,
            },
          ],
          error: null,
        });
      }

      if (fnName === "renew_document_extraction_lock") {
        const leaseSecs = Number(args.p_lease_seconds ?? 180);
        const startedMs = docState.processing_started_at
          ? Date.parse(docState.processing_started_at)
          : NaN;
        const valid = docState.processing_status === "processing" &&
          docState.processing_token === token &&
          Number.isFinite(startedMs) &&
          now - startedMs < leaseSecs * 1000;

        if (valid) {
          docState.processing_started_at = new Date(now).toISOString();
        }
        return Promise.resolve({ data: valid, error: null });
      }

      if (fnName === "complete_document_extraction_fenced") {
        if (
          docState.processing_status !== "processing" ||
          docState.processing_token !== token
        ) {
          return Promise.resolve({
            data: null,
            error: { message: "STALE_EXTRACTION_LOCK", code: "40001" },
          });
        }
        let extId: string | null = null;
        if (args.p_persist_extraction === true) {
          extId = `ext-${extractions.length + 1}`;
          extractions.push({
            id: extId,
            document_id: DOC_ID,
            extracted_data: args.p_extracted_data as Record<string, unknown>,
            extraction_model: String(args.p_extraction_model ?? ""),
          });
        }
        docState.document_type = String(args.p_document_type ?? "unknown");
        docState.processing_status = String(args.p_next_status ?? "extracted");
        docState.processing_started_at = null;
        docState.processing_token = null;
        return Promise.resolve({
          data: [{ extraction_result_id: extId }],
          error: null,
        });
      }

      if (fnName === "fail_document_extraction_fenced") {
        if (
          docState.processing_status === "processing" &&
          docState.processing_token === token
        ) {
          docState.processing_status = "failed";
          docState.processing_started_at = null;
          docState.processing_token = null;
          return Promise.resolve({ data: true, error: null });
        }
        return Promise.resolve({ data: false, error: null });
      }

      return Promise.resolve({ data: null, error: { message: "bad rpc" } });
    },
  } as unknown as SupabaseClient;

  return { authCtx, serviceClient, docState, extractions };
}

Deno.test("stale extraction Worker A finishing late cannot overwrite Worker B's reclaimed extraction", async () => {
  let clock = 1_700_000_000_000;
  const store = createSimulatedExtractionStore(() => clock);

  let releaseWorkerAGemini!: () => void;
  const workerAGeminiGate = new Promise<void>((resolve) => {
    releaseWorkerAGemini = resolve;
  });
  let workerAInGeminiResolve!: () => void;
  const workerAInGemini = new Promise<void>((resolve) => {
    workerAInGeminiResolve = resolve;
  });

  const makeFetch = (opts: {
    docType: string;
    applicantName: string;
    waitOnGate?: boolean;
  }): typeof fetch =>
  async (input, init) => {
    const url = typeof input === "string" ? input : input.toString();
    if (url === "https://storage.local/doc") {
      return new Response(new Uint8Array([37, 80, 68, 70, 45]), {
        status: 200,
        headers: { "Content-Length": "5", "Content-Type": "application/pdf" },
      });
    }
    if (url.endsWith("/upload/v1beta/files")) {
      return new Response(null, {
        status: 200,
        headers: { "x-goog-upload-url": "https://upload.local/s" },
      });
    }
    if (url === "https://upload.local/s") {
      if (init?.body instanceof ReadableStream) {
        await new Response(init.body).arrayBuffer();
      }
      return Response.json({
        file: {
          uri: "https://files.local/f",
          name: "files/f",
          mimeType: "application/pdf",
        },
      });
    }
    if (url.includes(":generateContent")) {
      if (opts.waitOnGate) {
        workerAInGeminiResolve();
        await workerAGeminiGate;
      }
      return Response.json({
        candidates: [
          {
            content: {
              parts: [
                {
                  text: JSON.stringify({
                    documentType: opts.docType,
                    confidence: 0.99,
                    qualityStatus: "ok",
                    qualityIssues: [],
                    extractedFields: { applicantName: opts.applicantName },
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

  // Worker A starts extraction and stalls inside Gemini.
  const workerAPromise = processOwnedDocument(
    store.authCtx,
    DOC_ID,
    { persistExtractionResult: true, nowMs: clock, leaseSeconds: 180 },
    store.serviceClient,
    {
      fetchFn: makeFetch({ docType: "unknown", applicantName: "Stale Name" }),
      gemini: {
        apiKey: "test-key",
        model: "gemini-3.5-flash-lite",
        fetchFn: makeFetch({
          docType: "unknown",
          applicantName: "Stale Name",
          waitOnGate: true,
        }),
      },
    },
  );

  await workerAInGemini;

  // Lease expires (181s elapsed).
  clock += 181_000;

  // Worker B reclaims the expired extraction and completes with valid data.
  const workerBResult = await processOwnedDocument(
    store.authCtx,
    DOC_ID,
    { persistExtractionResult: true, nowMs: clock, leaseSeconds: 180 },
    store.serviceClient,
    {
      fetchFn: makeFetch({ docType: "passport", applicantName: "Fresh Name" }),
      gemini: {
        apiKey: "test-key",
        model: "gemini-3.5-flash-lite",
        fetchFn: makeFetch({
          docType: "passport",
          applicantName: "Fresh Name",
        }),
      },
    },
  );

  assert(
    workerBResult.document.processing_status === "extracted" &&
      workerBResult.document.document_type === "passport",
    "Worker B must complete extraction cleanly",
  );
  assert(
    store.docState.processing_generation === 2,
    "Processing generation must increment on Worker B reclaim",
  );

  // Worker A wakes up late and tries to persist its stale result.
  releaseWorkerAGemini();
  let staleThrown = false;
  try {
    await workerAPromise;
  } catch (err) {
    staleThrown = err instanceof StaleExtractionLockError;
  }

  assert(
    staleThrown,
    "Stale Worker A must fail fenced with StaleExtractionLockError",
  );
  assert(
    store.extractions.length === 1 &&
      (store.extractions[0].extracted_data.fields as Record<string, unknown>)
          .applicantName === "Fresh Name",
    "Only Worker B's extraction result may be persisted",
  );
  assert(
    store.docState.processing_status === "extracted" &&
      store.docState.document_type === "passport",
    "Stale Worker A must NOT overwrite Worker B's document status or document_type",
  );
});

Deno.test("stale Worker A failing late cannot mark Worker B's active or completed extraction failed", async () => {
  let clock = 1_700_000_000_000;
  const store = createSimulatedExtractionStore(() => clock);

  let rejectWorkerAGemini!: (err: Error) => void;
  const workerAGeminiGate = new Promise<never>((_resolve, reject) => {
    rejectWorkerAGemini = reject;
  });
  let workerAStartedResolve!: () => void;
  const workerAStarted = new Promise<void>((resolve) => {
    workerAStartedResolve = resolve;
  });

  const storageFetch: typeof fetch = () =>
    Promise.resolve(
      new Response(new Uint8Array([37, 80, 68, 70, 45]), {
        status: 200,
        headers: { "Content-Length": "5", "Content-Type": "application/pdf" },
      }),
    );

  const workerAPromise = processOwnedDocument(
    store.authCtx,
    DOC_ID,
    { persistExtractionResult: true, nowMs: clock, leaseSeconds: 180 },
    store.serviceClient,
    {
      fetchFn: storageFetch,
      gemini: {
        apiKey: "test-key",
        model: "gemini-3.5-flash-lite",
        fetchFn: async (input) => {
          const url = typeof input === "string" ? input : input.toString();
          if (url.endsWith("/upload/v1beta/files")) {
            return new Response(null, {
              status: 200,
              headers: { "x-goog-upload-url": "https://upload.local/s" },
            });
          }
          if (url === "https://upload.local/s") {
            return Response.json({
              file: {
                uri: "https://files.local/f",
                name: "files/f",
                mimeType: "application/pdf",
              },
            });
          }
          if (url.includes(":generateContent")) {
            workerAStartedResolve();
            return await workerAGeminiGate;
          }
          return new Response(null, { status: 200 });
        },
      },
    },
  );

  await workerAStarted;
  clock += 181_000;

  // Worker B reclaims the lock cleanly while Worker A is stuck.
  const claimB = await store.serviceClient.rpc(
    "claim_document_extraction_lock",
    {
      p_document_id: DOC_ID,
      p_user_id: USER_ID,
      p_processing_token: "99999999-9999-4999-8999-999999999999",
      p_lease_seconds: 180,
    },
  );
  assert(
    Array.isArray(claimB.data) && claimB.data[0].claimed === true,
    "Worker B must reclaim lock",
  );

  // Worker A throws late error; fail_document_extraction_fenced must NOT touch B's lock.
  rejectWorkerAGemini(new Error("late network timeout"));
  let workerAFailed = false;
  try {
    await workerAPromise;
  } catch {
    workerAFailed = true;
  }
  assert(workerAFailed, "Worker A expected to throw");
  assert(
    store.docState.processing_status === "processing" &&
      store.docState.processing_token ===
        "99999999-9999-4999-8999-999999999999",
    "Stale Worker A failure must NOT overwrite Worker B's active processing state",
  );
});
