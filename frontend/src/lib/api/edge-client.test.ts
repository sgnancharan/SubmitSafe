import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createSubmitSafeEdgeClient, EdgeFunctionError } from "./edge-client";

describe("createSubmitSafeEdgeClient", () => {
  it("fails closed with 401 EdgeFunctionError when no access token exists", async () => {
    const client = createSubmitSafeEdgeClient({
      getAccessToken: async () => null,
      supabaseUrl: "https://example.supabase.co",
      anonKey: "anon-key",
    });

    await assert.rejects(
      () => client.analyzeApplication({ applicationId: "app-1" }),
      (err: unknown) =>
        err instanceof EdgeFunctionError &&
        err.status === 401 &&
        err.code === "UNAUTHORIZED",
    );
  });

  it("sends Bearer JWT and routes calls to /functions/v1/*", async () => {
    let seenUrl = "";
    let seenAuth = "";

    const client = createSubmitSafeEdgeClient({
      getAccessToken: async () => "user-jwt-token",
      supabaseUrl: "https://example.supabase.co",
      anonKey: "anon-key",
      fetchFn: async (input, init) => {
        seenUrl = typeof input === "string" ? input : input.toString();
        const headers = new Headers(init?.headers);
        seenAuth = headers.get("Authorization") ?? "";
        return Response.json({ replacedDocumentId: "old", newDocumentId: "new" });
      },
    });

    await client.replaceDocument({
      oldDocumentId: "old-id",
      newDocumentId: "new-id",
    });

    assert.equal(
      seenUrl,
      "https://example.supabase.co/functions/v1/documents/replace",
    );
    assert.equal(seenAuth, "Bearer user-jwt-token");
  });
});
