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
