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

Deno.test("deleteStorageObjectIdempotent treats missing object as already_missing", async () => {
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
