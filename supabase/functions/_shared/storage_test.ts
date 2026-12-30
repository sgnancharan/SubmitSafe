import type { SupabaseClient } from "@supabase/supabase-js";
import {
  deleteStorageObjectIdempotent,
  MAX_EDGE_PROCESSABLE_BYTES,
  openStorageStream,
} from "./storage.ts";

function assert(condition: boolean, message: string): asserts condition {
  if (!condition) {
    throw new Error(message);
  }
}

const TEST_REST_CONFIG = {
  supabaseUrl: "https://example.supabase.co",
  anonKey: "test-anon-key",
  accessToken: "test-user-jwt",
};

const unusedSupabase = {} as unknown as SupabaseClient;

Deno.test("openStorageStream rejects files exceeding 15 MiB Edge budget", async () => {
  const oversized = MAX_EDGE_PROCESSABLE_BYTES + 1;
  const mockFetch: typeof fetch = () =>
    Promise.resolve(
      new Response(new Uint8Array([1, 2, 3]), {
        status: 200,
        headers: {
          "Content-Length": String(oversized),
          "Content-Type": "application/pdf",
        },
      }),
    );

  let threw = false;
  try {
    await openStorageStream(
      "https://storage.example/signed",
      oversized,
      "application/pdf",
      mockFetch,
    );
  } catch (err) {
    threw = err instanceof Error &&
      err.message === "FILE_TOO_LARGE_FOR_EDGE_PROCESSING";
  }

  assert(threw, "Expected FILE_TOO_LARGE_FOR_EDGE_PROCESSING error");
});

Deno.test("deleteStorageObjectIdempotent propagates real AbortSignal to REST DELETE and treats 404/not_found as already_missing", async () => {
  let seenSignal: AbortSignal | null | undefined;
  let seenMethod = "";
  let seenUrl = "";
  let seenAuth = "";

  const mockFetch404: typeof fetch = (input, init) => {
    seenUrl = typeof input === "string" ? input : input.toString();
    seenMethod = init?.method ?? "";
    seenSignal = init?.signal;
    seenAuth = new Headers(init?.headers).get("Authorization") ?? "";
    return Promise.resolve(new Response(null, { status: 404 }));
  };

  const status404 = await deleteStorageObjectIdempotent(
    unusedSupabase,
    "user/app/my file.pdf",
    3,
    { ...TEST_REST_CONFIG, fetchFn: mockFetch404, retryBackoffMs: 5 },
  );
  assert(
    status404 === "already_missing",
    `Expected already_missing for 404, got ${status404}`,
  );
  assert(seenMethod === "DELETE", `Expected DELETE, got ${seenMethod}`);
  assert(
    seenUrl ===
      "https://example.supabase.co/storage/v1/object/application-documents/user/app/my%20file.pdf",
    `Unexpected REST URL: ${seenUrl}`,
  );
  assert(seenAuth === "Bearer test-user-jwt", "Expected bearer JWT header");
  assert(seenSignal instanceof AbortSignal, "Expected AbortSignal passed");
  assert(!seenSignal.aborted, "Expected non-aborted signal on 404");

  const mockFetchJsonNotFound: typeof fetch = () =>
    Promise.resolve(
      Response.json(
        { error: "not_found", statusCode: "404", message: "Object not found" },
        { status: 400 },
      ),
    );
  const statusJson = await deleteStorageObjectIdempotent(
    unusedSupabase,
    "user/app/file.pdf",
    3,
    { ...TEST_REST_CONFIG, fetchFn: mockFetchJsonNotFound, retryBackoffMs: 5 },
  );
  assert(
    statusJson === "already_missing",
    `Expected already_missing for JSON not_found, got ${statusJson}`,
  );
});

Deno.test("deleteStorageObjectIdempotent aborts hung REST DELETE via AbortSignal and succeeds on retry", async () => {
  let attempts = 0;
  let firstSignalAborted = false;

  const mockFetch: typeof fetch = (_input, init) => {
    attempts++;
    if (attempts === 1) {
      return new Promise((_resolve, reject) => {
        const signal = init?.signal;
        if (!signal) {
          reject(new Error("Missing AbortSignal"));
          return;
        }
        signal.addEventListener("abort", () => {
          firstSignalAborted = true;
          reject(new DOMException("Aborted", "AbortError"));
        }, { once: true });
      });
    }
    return Promise.resolve(new Response(null, { status: 200 }));
  };

  const status = await deleteStorageObjectIdempotent(
    unusedSupabase,
    "user/app/file.pdf",
    3,
    {
      ...TEST_REST_CONFIG,
      fetchFn: mockFetch,
      timeoutMs: 25,
      retryBackoffMs: 5,
    },
  );

  assert(firstSignalAborted, "Expected attempt 1 AbortSignal to fire");
  assert(status === "deleted", `Expected deleted on retry, got ${status}`);
  assert(attempts === 2, `Expected 2 attempts, got ${attempts}`);
});

Deno.test("deleteStorageObjectIdempotent returns ambiguous when all attempts abort/timeout without dangling timers", async () => {
  let attempts = 0;
  let abortedCount = 0;

  const mockFetch: typeof fetch = (_input, init) => {
    attempts++;
    return new Promise((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => {
        abortedCount++;
        reject(new DOMException("Aborted", "AbortError"));
      }, { once: true });
    });
  };

  const status = await deleteStorageObjectIdempotent(
    unusedSupabase,
    "user/app/file.pdf",
    3,
    {
      ...TEST_REST_CONFIG,
      fetchFn: mockFetch,
      timeoutMs: 20,
      retryBackoffMs: 5,
    },
  );

  assert(status === "ambiguous", `Expected ambiguous, got ${status}`);
  assert(attempts === 3, `Expected 3 attempts, got ${attempts}`);
  assert(abortedCount === 3, `Expected 3 aborts, got ${abortedCount}`);
});

Deno.test("deleteStorageObjectIdempotent returns failed on explicit non-404 HTTP errors", async () => {
  let attempts = 0;
  const mockFetch: typeof fetch = () => {
    attempts++;
    return Promise.resolve(
      Response.json(
        { error: "internal_error", message: "Storage backend rejected" },
        { status: 500 },
      ),
    );
  };

  const status = await deleteStorageObjectIdempotent(
    unusedSupabase,
    "user/app/file.pdf",
    3,
    {
      ...TEST_REST_CONFIG,
      fetchFn: mockFetch,
      timeoutMs: 50,
      retryBackoffMs: 5,
    },
  );

  assert(status === "failed", `Expected failed, got ${status}`);
  assert(attempts === 3, `Expected 3 attempts, got ${attempts}`);
});

Deno.test("deleteStorageObjectIdempotent stays ambiguous if any earlier attempt was ambiguous and later attempts fail definitively", async () => {
  let attempts = 0;
  const mockFetch: typeof fetch = () => {
    attempts++;
    if (attempts === 1) {
      return Promise.reject(new TypeError("network socket dropped"));
    }
    return Promise.resolve(
      Response.json({ message: "server rejected" }, { status: 500 }),
    );
  };

  const status = await deleteStorageObjectIdempotent(
    unusedSupabase,
    "user/app/file.pdf",
    2,
    {
      ...TEST_REST_CONFIG,
      fetchFn: mockFetch,
      timeoutMs: 50,
      retryBackoffMs: 5,
    },
  );

  assert(
    status === "ambiguous",
    `Expected fail-safe ambiguous status, got ${status}`,
  );
  assert(attempts === 2, `Expected 2 attempts, got ${attempts}`);
});

Deno.test("deleteStorageObjectIdempotent stops retrying immediately when beforeRetry returns false or throws", async () => {
  let attempts = 0;
  const mockFetch: typeof fetch = () => {
    attempts++;
    return Promise.resolve(
      Response.json({ message: "transient failure" }, { status: 503 }),
    );
  };

  const statusFalse = await deleteStorageObjectIdempotent(
    unusedSupabase,
    "user/app/file.pdf",
    3,
    {
      ...TEST_REST_CONFIG,
      fetchFn: mockFetch,
      timeoutMs: 50,
      retryBackoffMs: 5,
      beforeRetry: () => Promise.resolve(false),
    },
  );
  assert(
    statusFalse === "lock_lost",
    `Expected lock_lost when beforeRetry returns false, got ${statusFalse}`,
  );
  assert(
    attempts === 1,
    `Expected retries halted after 1 attempt, got ${attempts}`,
  );

  attempts = 0;
  const statusThrow = await deleteStorageObjectIdempotent(
    unusedSupabase,
    "user/app/file.pdf",
    3,
    {
      ...TEST_REST_CONFIG,
      fetchFn: mockFetch,
      timeoutMs: 50,
      retryBackoffMs: 5,
      beforeRetry: () => Promise.reject(new Error("rpc failed")),
    },
  );
  assert(
    statusThrow === "lock_lost",
    `Expected lock_lost when beforeRetry throws, got ${statusThrow}`,
  );
  assert(
    attempts === 1,
    `Expected retries halted after throw, got ${attempts}`,
  );
});

Deno.test("deleteStorageObjectIdempotent legacy remove() fallback treats missing object as already_missing", async () => {
  const mockSupabase = {
    storage: {
      from: () => ({
        remove: () =>
          Promise.resolve({
            data: null,
            error: { message: "Object not found", statusCode: "404" },
          }),
      }),
    },
  } as unknown as SupabaseClient;

  const status = await deleteStorageObjectIdempotent(
    mockSupabase,
    "user/app/file.pdf",
  );
  assert(
    status === "already_missing",
    `Expected already_missing, got ${status}`,
  );
});

Deno.test("BH-06: matchesDocumentMagicBytes accepts valid PDF, JPEG, PNG, and WebP signatures and rejects spoofing/truncation", async () => {
  const { matchesDocumentMagicBytes } = await import("./storage.ts");
  const pdf = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]);
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const webp = new Uint8Array([
    0x52,
    0x49,
    0x46,
    0x46,
    0x24,
    0x00,
    0x00,
    0x00,
    0x57,
    0x45,
    0x42,
    0x50,
  ]);

  assert(matchesDocumentMagicBytes(pdf, "application/pdf"), "Valid PDF");
  assert(matchesDocumentMagicBytes(jpeg, "image/jpeg"), "Valid JPEG");
  assert(matchesDocumentMagicBytes(png, "image/png"), "Valid PNG");
  assert(matchesDocumentMagicBytes(webp, "image/webp"), "Valid WebP");

  // Spoofing / mismatch
  assert(!matchesDocumentMagicBytes(jpeg, "application/pdf"), "JPEG as PDF");
  assert(!matchesDocumentMagicBytes(pdf, "image/png"), "PDF as PNG");
  assert(
    !matchesDocumentMagicBytes(
      new TextEncoder().encode("<html>evil</html>"),
      "application/pdf",
    ),
    "HTML spoofed as PDF",
  );
  // Truncated headers
  assert(
    !matchesDocumentMagicBytes(
      new Uint8Array([0x25, 0x50, 0x44, 0x46]),
      "application/pdf",
    ),
    "Truncated PDF header",
  );
  assert(
    !matchesDocumentMagicBytes(new Uint8Array([0x89, 0x50, 0x4e]), "image/png"),
    "Truncated PNG header",
  );
  assert(
    !matchesDocumentMagicBytes(webp.subarray(0, 10), "image/webp"),
    "Truncated WebP header",
  );
  // Unsupported MIME
  assert(!matchesDocumentMagicBytes(pdf, "text/html"), "Unsupported MIME");
});

Deno.test("BH-06: verifyMagicBytesStream cancels stream without reading whole file on mismatch and preserves bytes on match", async () => {
  const { verifyMagicBytesStream } = await import("./storage.ts");

  // Mismatch cancels after reading only the first tiny chunk.
  let chunksPulled = 0;
  let cancelled = false;
  const spoofedStream = new ReadableStream<Uint8Array>({
    pull(controller) {
      chunksPulled++;
      controller.enqueue(
        new Uint8Array([0x3c, 0x68, 0x74, 0x6d, 0x6c, 0x3e, 0, 0, 0, 0, 0, 0]),
      );
    },
    cancel() {
      cancelled = true;
    },
  });

  let threw = false;
  try {
    await verifyMagicBytesStream(spoofedStream, "application/pdf");
  } catch (err) {
    threw = err instanceof Error &&
      err.message === "DOCUMENT_SIGNATURE_MISMATCH";
  }
  assert(threw, "Expected DOCUMENT_SIGNATURE_MISMATCH");
  assert(cancelled, "Expected underlying stream cancelled on mismatch");
  assert(
    chunksPulled === 1,
    `Expected bounded 1-chunk read, pulled ${chunksPulled}`,
  );

  // Valid multi-chunk PDF preserves every single byte downstream.
  const part1 = new Uint8Array([0x25, 0x50, 0x44]); // "%PD"
  const part2 = new Uint8Array([0x46, 0x2d, 0x31, 0x2e, 0x37]); // "F-1.7"
  const part3 = new Uint8Array([0x0a, 0x25, 0x25, 0x45, 0x4f, 0x46]);
  let idx = 0;
  const parts = [part1, part2, part3];
  const validStream = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (idx < parts.length) {
        controller.enqueue(parts[idx++]);
      } else {
        controller.close();
      }
    },
  });

  const verified = await verifyMagicBytesStream(validStream, "application/pdf");
  const allBytes = new Uint8Array(await new Response(verified).arrayBuffer());
  const expectedLen = part1.length + part2.length + part3.length;
  assert(
    allBytes.length === expectedLen &&
      allBytes[0] === 0x25 &&
      allBytes[4] === 0x2d &&
      allBytes[expectedLen - 1] === 0x46,
    "Verified stream must replay all initial + remaining bytes intact",
  );
});
