import {
  deleteGeminiFile,
  generateStructuredJson,
  uploadFileResumableToGemini,
} from "./gemini_client.ts";

function assert(condition: boolean, message: string): asserts condition {
  if (!condition) {
    throw new Error(message);
  }
}

Deno.test("uploadFileResumableToGemini uses x-goog-api-key header and two-step resumable protocol", async () => {
  const seenCalls: Array<{
    url: string;
    method: string;
    headers: Record<string, string>;
  }> = [];

  const mockFetch: typeof fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input.toString();
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((v, k) => {
      headers[k.toLowerCase()] = v;
    });
    seenCalls.push({ url, method: init?.method ?? "GET", headers });

    if (url.endsWith("/upload/v1beta/files")) {
      return new Response(null, {
        status: 200,
        headers: {
          "x-goog-upload-url": "https://upload.example/session-1",
        },
      });
    }

    if (url === "https://upload.example/session-1") {
      // Drain stream so Deno resource sanitizer closes cleanly
      if (init?.body instanceof ReadableStream) {
        await new Response(init.body).arrayBuffer();
      }
      return Response.json({
        file: {
          uri: "https://generativelanguage.googleapis.com/v1beta/files/abc123",
          name: "files/abc123",
          mimeType: "application/pdf",
        },
      });
    }

    return new Response("unexpected", { status: 500 });
  };

  const bytes = new Uint8Array([37, 80, 68, 70]);
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    },
  });

  const uploaded = await uploadFileResumableToGemini(
    {
      stream,
      contentLength: bytes.byteLength,
      mimeType: "application/pdf",
      displayName: "doc-uuid-1",
    },
    { fetchFn: mockFetch, apiKey: "fake-key", model: "gemini-3.5-flash-lite" },
  );

  assert(seenCalls.length === 2, "Expected start + upload calls");
  assert(
    !seenCalls[0].url.includes("fake-key"),
    "API key must never appear in URL",
  );
  assert(
    seenCalls[0].headers["x-goog-api-key"] === "fake-key",
    "Expected x-goog-api-key header",
  );
  assert(
    seenCalls[0].headers["x-goog-upload-command"] === "start",
    "Expected resumable start command",
  );
  assert(
    seenCalls[1].headers["x-goog-upload-command"] === "upload, finalize",
    "Expected upload, finalize command",
  );
  assert(uploaded.name === "files/abc123", "Expected returned file name");
});

Deno.test("generateStructuredJson uses configured model and parses JSON", async () => {
  let calledUrl = "";
  const mockFetch: typeof fetch = (input) => {
    calledUrl = typeof input === "string" ? input : input.toString();
    return Promise.resolve(
      Response.json({
        candidates: [
          {
            content: {
              parts: [{ text: JSON.stringify({ documentType: "passport" }) }],
            },
          },
        ],
      }),
    );
  };

  const res = await generateStructuredJson<{ documentType: string }>(
    {
      systemInstruction: "system",
      prompt: "prompt",
      responseSchema: { type: "OBJECT" },
    },
    { fetchFn: mockFetch, apiKey: "fake-key", model: "gemini-3.5-flash-lite" },
  );

  assert(
    calledUrl.includes("models/gemini-3.5-flash-lite:generateContent"),
    "Expected configured model in endpoint URL",
  );
  assert(res.data.documentType === "passport", "Expected parsed JSON output");
});

Deno.test("deleteGeminiFile calls DELETE with x-goog-api-key", async () => {
  let deletedUrl = "";
  let method = "";
  const mockFetch: typeof fetch = (input, init) => {
    deletedUrl = typeof input === "string" ? input : input.toString();
    method = init?.method ?? "";
    return Promise.resolve(new Response(null, { status: 200 }));
  };

  await deleteGeminiFile("files/abc123", {
    fetchFn: mockFetch,
    apiKey: "fake-key",
    model: "gemini-3.5-flash-lite",
  });

  assert(method === "DELETE", "Expected DELETE method");
  assert(deletedUrl.endsWith("/v1beta/files/abc123"), "Expected file path");
});

Deno.test("BH-04: upload_start timeout aborts cleanly, never retries blindly, and leaks no secrets", async () => {
  const { GeminiRequestError } = await import("./gemini_client.ts");
  let attempts = 0;
  let aborted = false;

  const mockFetch: typeof fetch = (_input, init) => {
    attempts++;
    return new Promise((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => {
        aborted = true;
        reject(new DOMException("Aborted", "AbortError"));
      }, { once: true });
    });
  };

  const stream = new ReadableStream<Uint8Array>({
    start(c) {
      c.enqueue(new Uint8Array([1, 2, 3]));
      c.close();
    },
  });

  let caught: unknown;
  try {
    await uploadFileResumableToGemini(
      {
        stream,
        contentLength: 3,
        mimeType: "application/pdf",
        displayName: "doc-1",
      },
      {
        fetchFn: mockFetch,
        apiKey: "super-secret-key",
        model: "gemini-3.5-flash-lite",
        uploadStartTimeoutMs: 25,
      },
    );
  } catch (err) {
    caught = err;
  }

  await stream.cancel().catch(() => {});
  assert(aborted, "Expected AbortSignal to fire during upload_start");
  assert(attempts === 1, `Expected 1 attempt on timeout, got ${attempts}`);
  assert(
    caught instanceof GeminiRequestError &&
      caught.kind === "timeout" &&
      caught.operation === "upload_start" &&
      !caught.message.includes("super-secret-key"),
    "Expected safe typed timeout error for upload_start",
  );
});

Deno.test("BH-04: upload_chunk timeout aborts non-idempotent upload without retrying or leaking upload URL", async () => {
  const { GeminiRequestError } = await import("./gemini_client.ts");
  let uploadAttempts = 0;
  let chunkAborted = false;
  const secretUploadUrl = "https://upload.example/secret-session-token-xyz";

  const mockFetch: typeof fetch = (input, init) => {
    const url = typeof input === "string" ? input : input.toString();
    if (url.endsWith("/upload/v1beta/files")) {
      return Promise.resolve(
        new Response(null, {
          status: 200,
          headers: { "x-goog-upload-url": secretUploadUrl },
        }),
      );
    }
    uploadAttempts++;
    return new Promise((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => {
        chunkAborted = true;
        reject(new DOMException("Aborted", "AbortError"));
      }, { once: true });
    });
  };

  const stream = new ReadableStream<Uint8Array>({
    start(c) {
      c.enqueue(new Uint8Array([1, 2, 3, 4]));
      c.close();
    },
  });

  let caught: unknown;
  try {
    await uploadFileResumableToGemini(
      {
        stream,
        contentLength: 4,
        mimeType: "application/pdf",
        displayName: "doc-2",
      },
      {
        fetchFn: mockFetch,
        apiKey: "fake-key",
        model: "gemini-3.5-flash-lite",
        uploadChunkTimeoutMs: 25,
      },
    );
  } catch (err) {
    caught = err;
  }

  assert(chunkAborted, "Expected AbortSignal to fire during upload_chunk");
  assert(
    uploadAttempts === 1,
    `Expected single non-idempotent chunk attempt, got ${uploadAttempts}`,
  );
  assert(
    caught instanceof GeminiRequestError &&
      caught.kind === "timeout" &&
      caught.operation === "upload_chunk" &&
      !caught.message.includes(secretUploadUrl),
    "Expected safe typed timeout error without leaking upload URL",
  );
});

Deno.test("BH-04: generateContent distinguishes timeout, caller cancellation, HTTP error, and network failure", async () => {
  const { GeminiRequestError } = await import("./gemini_client.ts");

  // 1. Timeout (no blind retry)
  let timeoutAttempts = 0;
  const timeoutFetch: typeof fetch = (_input, init) => {
    timeoutAttempts++;
    return new Promise((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => {
        reject(new DOMException("Aborted", "AbortError"));
      }, { once: true });
    });
  };
  let err1: unknown;
  try {
    await generateStructuredJson(
      {
        systemInstruction: "s",
        prompt: "p",
        responseSchema: { type: "OBJECT" },
        timeoutMs: 25,
      },
      {
        fetchFn: timeoutFetch,
        apiKey: "fake-key",
        model: "gemini-3.5-flash-lite",
      },
    );
  } catch (err) {
    err1 = err;
  }
  assert(
    timeoutAttempts === 1 &&
      err1 instanceof GeminiRequestError &&
      err1.kind === "timeout",
    "Expected single-attempt timeout error on generate",
  );

  // 2. Caller cancellation (aborts immediately, no retry)
  let cancelAttempts = 0;
  const caller = new AbortController();
  const cancelFetch: typeof fetch = (_input, init) => {
    cancelAttempts++;
    return new Promise((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => {
        reject(new DOMException("Caller abort", "AbortError"));
      }, { once: true });
      setTimeout(() => caller.abort(), 10);
    });
  };
  let err2: unknown;
  try {
    await generateStructuredJson(
      {
        systemInstruction: "s",
        prompt: "p",
        responseSchema: { type: "OBJECT" },
        timeoutMs: 500,
        signal: caller.signal,
      },
      {
        fetchFn: cancelFetch,
        apiKey: "fake-key",
        model: "gemini-3.5-flash-lite",
      },
    );
  } catch (err) {
    err2 = err;
  }
  assert(
    cancelAttempts === 1 &&
      err2 instanceof GeminiRequestError &&
      err2.kind === "cancelled",
    "Expected single-attempt cancelled error on caller abort",
  );

  // 3. HTTP error
  let err3: unknown;
  try {
    await generateStructuredJson(
      {
        systemInstruction: "s",
        prompt: "p",
        responseSchema: { type: "OBJECT" },
      },
      {
        fetchFn: () => Promise.resolve(new Response("bad", { status: 400 })),
        apiKey: "fake-key",
        model: "gemini-3.5-flash-lite",
      },
    );
  } catch (err) {
    err3 = err;
  }
  assert(
    err3 instanceof GeminiRequestError &&
      err3.kind === "http" &&
      err3.status === 400,
    "Expected typed HTTP error",
  );

  // 4. Network error (retries up to maxAttempts and surfaces kind='network')
  let netAttempts = 0;
  let err4: unknown;
  try {
    await generateStructuredJson(
      {
        systemInstruction: "s",
        prompt: "p",
        responseSchema: { type: "OBJECT" },
      },
      {
        fetchFn: () => {
          netAttempts++;
          return Promise.reject(new TypeError("socket hang up"));
        },
        apiKey: "fake-key",
        model: "gemini-3.5-flash-lite",
      },
    );
  } catch (err) {
    err4 = err;
  }
  assert(
    netAttempts === 3 &&
      err4 instanceof GeminiRequestError &&
      err4.kind === "network",
    `Expected 3 attempts and kind='network', got attempts=${netAttempts}`,
  );
});

Deno.test("BH-04: deleteGeminiFile enforces bounded AbortController timeout", async () => {
  const { GeminiRequestError } = await import("./gemini_client.ts");
  let aborted = false;
  let caught: unknown;

  try {
    await deleteGeminiFile("files/slow-cleanup", {
      apiKey: "fake-key",
      model: "gemini-3.5-flash-lite",
      deleteTimeoutMs: 25,
      fetchFn: (_input, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            aborted = true;
            reject(new DOMException("Aborted", "AbortError"));
          }, { once: true });
        }),
    });
  } catch (err) {
    caught = err;
  }

  assert(aborted, "Expected deleteGeminiFile to abort on timeout");
  assert(
    caught instanceof GeminiRequestError &&
      caught.kind === "timeout" &&
      caught.operation === "delete",
    "Expected typed timeout error from deleteGeminiFile",
  );
});

Deno.test("generateStructuredJson skips thinking parts and parses final JSON text", async () => {
  const result = await generateStructuredJson<{ ok: boolean }>(
    {
      systemInstruction: "Return JSON",
      prompt: "Ping",
      responseSchema: { type: "OBJECT", properties: { ok: { type: "BOOLEAN" } } },
    },
    {
      apiKey: "fake-key",
      model: "gemini-3.5-flash-lite",
      fetchFn: () =>
        Promise.resolve(
          new Response(
            JSON.stringify({
              candidates: [
                {
                  content: {
                    parts: [
                      { thought: true, text: "thinking..." },
                      { text: '{"ok":true}', thoughtSignature: "sig" },
                    ],
                  },
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          ),
        ),
    },
  );

  assert(result.data.ok === true, "Expected JSON part after thinking part");
  assert(
    result.model === "gemini-3.5-flash-lite",
    "Expected configured model name returned",
  );
});
