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

  it("routes askAssistant to POST /functions/v1/assistant", async () => {
    let seenUrl = "";
    let seenMethod = "";
    let seenBody: unknown = null;

    const client = createSubmitSafeEdgeClient({
      getAccessToken: async () => "user-jwt",
      supabaseUrl: "https://example.supabase.co",
      anonKey: "anon-key",
      fetchFn: async (input, init) => {
        seenUrl = typeof input === "string" ? input : input.toString();
        seenMethod = init?.method ?? "";
        seenBody = JSON.parse(String(init?.body ?? "{}"));
        return Response.json({
          applicationId: "app-1",
          model: "gemini-3.5-flash-lite",
          answer: "Upload your passport.",
          confirmedFacts: [],
          verifiedOfficialGuidance: [],
          unverifiedStarterGuidance: [],
          aiSuggestions: [],
          cannotVerify: [],
          citedUrls: [],
          contextSummary: {
            confirmedRequirementCount: 0,
            proposedRequirementCount: 0,
            verifiedOfficialTemplateCount: 0,
            starterUnverifiedTemplateCount: 1,
            uploadedDocumentCount: 0,
            hasActiveVerificationRun: false,
          },
          disclaimer: "Guidance only.",
        });
      },
    });

    const res = await client.askAssistant({
      applicationId: "app-1",
      question: "What do I need?",
      conversationHistory: [{ role: "user", content: "Hi" }],
    });

    assert.equal(
      seenUrl,
      "https://example.supabase.co/functions/v1/assistant",
    );
    assert.equal(seenMethod, "POST");
    assert.deepEqual(seenBody, {
      applicationId: "app-1",
      question: "What do I need?",
      conversationHistory: [{ role: "user", content: "Hi" }],
    });
    assert.equal(res.answer, "Upload your passport.");
  });

  it("extracts Retry-After header on 429 when absent from JSON details", async () => {
    const client = createSubmitSafeEdgeClient({
      getAccessToken: async () => "user-jwt",
      supabaseUrl: "https://example.supabase.co",
      anonKey: "anon-key",
      fetchFn: async () =>
        new Response(
          JSON.stringify({
            error: { code: "RATE_LIMITED", message: "Slow down" },
          }),
          {
            status: 429,
            headers: {
              "Content-Type": "application/json",
              "Retry-After": "14",
            },
          },
        ),
    });

    await assert.rejects(
      () => client.analyzeApplication({ applicationId: "app-1" }),
      (err: unknown) =>
        err instanceof EdgeFunctionError &&
        err.status === 429 &&
        (err.details as { retryAfterSeconds?: number })?.retryAfterSeconds ===
          14,
    );
  });

  it("wraps raw fetch rejections (CORS/network) in actionable EdgeFunctionError", async () => {
    const client = createSubmitSafeEdgeClient({
      supabaseUrl: "https://example.supabase.co",
      anonKey: "anon-key",
      getAccessToken: async () => "jwt-token",
      fetchFn: async () => {
        throw new TypeError("Failed to fetch");
      },
    });

    await assert.rejects(
      () => client.analyzeApplication({ applicationId: "app-1" }),
      (err: unknown) =>
        err instanceof EdgeFunctionError &&
        err.status === 0 &&
        err.code === "NETWORK_ERROR" &&
        err.message.includes("ALLOWED_ORIGINS"),
    );
  });
});
