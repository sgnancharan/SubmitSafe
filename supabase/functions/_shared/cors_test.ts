import { getCorsHeaders, handleCorsPreflight } from "./cors.ts";
import { errorResponse, jsonResponse } from "./response.ts";

function assert(condition: boolean, message: string): asserts condition {
  if (!condition) {
    throw new Error(message);
  }
}

Deno.test("authenticated CORS allows allowlisted origin and blocks unknown origins", () => {
  const prev = Deno.env.get("ALLOWED_ORIGINS");
  Deno.env.set("ALLOWED_ORIGINS", "https://app.submitsafe.example");

  try {
    const allowedReq = new Request("http://localhost/functions/v1/documents", {
      headers: { Origin: "https://app.submitsafe.example" },
    });
    const allowedHeaders = getCorsHeaders(allowedReq);
    assert(
      allowedHeaders["Access-Control-Allow-Origin"] ===
        "https://app.submitsafe.example",
      "Expected allowlisted origin to be reflected",
    );

    const unknownReq = new Request("http://localhost/functions/v1/documents", {
      headers: { Origin: "https://evil.example" },
    });
    const unknownHeaders = getCorsHeaders(unknownReq);
    assert(
      unknownHeaders["Access-Control-Allow-Origin"] === undefined,
      "Expected unknown origin not to receive Access-Control-Allow-Origin",
    );
  } finally {
    if (prev === undefined) Deno.env.delete("ALLOWED_ORIGINS");
    else Deno.env.set("ALLOWED_ORIGINS", prev);
  }
});

Deno.test("default CORS fallback allows both production origins and localhost while rejecting unknown origins", () => {
  const prev = Deno.env.get("ALLOWED_ORIGINS");
  Deno.env.delete("ALLOWED_ORIGINS");

  try {
    for (
      const origin of [
        "https://submitsafe.coded.in.net",
        "https://submitsafe-sgnancharans-projects.vercel.app",
        "http://localhost:3000",
        "http://127.0.0.1:3000",
      ]
    ) {
      const req = new Request(
        "http://localhost/functions/v1/preview-register",
        {
          method: "OPTIONS",
          headers: { Origin: origin },
        },
      );
      const res = handleCorsPreflight(req);
      assert(
        res !== null && res.status === 204,
        `Expected 204 preflight for ${origin}`,
      );
      assert(
        res.headers.get("Access-Control-Allow-Origin") === origin,
        `Expected ${origin} to be reflected`,
      );
      assert(
        res.headers.get("Access-Control-Allow-Headers") ===
          "authorization, x-client-info, apikey, content-type",
        "Expected required allowed headers",
      );
      assert(
        res.headers.get("Access-Control-Allow-Origin") !== "*",
        "Must never return wildcard origin",
      );
    }

    const evilRes = handleCorsPreflight(
      new Request("http://localhost/functions/v1/preview-register", {
        method: "OPTIONS",
        headers: { Origin: "https://evil.example" },
      }),
    );
    assert(evilRes !== null && evilRes.status === 204, "Expected 204 response");
    assert(
      evilRes.headers.get("Access-Control-Allow-Origin") === null,
      "Expected evil origin to be rejected",
    );
  } finally {
    if (prev === undefined) Deno.env.delete("ALLOWED_ORIGINS");
    else Deno.env.set("ALLOWED_ORIGINS", prev);
  }
});

Deno.test("preflight sets Access-Control-Max-Age and omits wildcard on authenticated endpoints", () => {
  const req = new Request("http://localhost/functions/v1/documents", {
    method: "OPTIONS",
    headers: { Origin: "http://localhost:3000" },
  });
  const res = handleCorsPreflight(req);
  assert(res !== null && res.status === 204, "Expected 204 preflight response");
  assert(
    res.headers.get("Access-Control-Allow-Origin") === "http://localhost:3000",
    "Expected default local dev origin",
  );
  assert(
    res.headers.get("Access-Control-Max-Age") === "86400",
    "Expected Access-Control-Max-Age header",
  );
});

Deno.test("authenticated JSON responses set Cache-Control: no-store, private and Vary: Origin, Authorization", async () => {
  const req = new Request("http://localhost/functions/v1/intake-chat", {
    method: "GET",
    headers: { Origin: "https://submitsafe.coded.in.net" },
  });

  const okRes = jsonResponse(req, { conversations: [] }, 200);
  assert(
    okRes.headers.get("Cache-Control") === "no-store, private",
    `Expected no-store, private, got ${okRes.headers.get("Cache-Control")}`,
  );
  const okVary = (okRes.headers.get("Vary") ?? "")
    .split(",")
    .map((v) => v.trim().toLowerCase());
  assert(okVary.includes("origin"), "Expected Vary to include Origin");
  assert(
    okVary.includes("authorization"),
    "Expected Vary to include Authorization",
  );
  assert(
    okRes.headers.get("Access-Control-Allow-Origin") ===
      "https://submitsafe.coded.in.net",
    "Expected reflected production origin",
  );
  assert(
    (okRes.headers.get("Content-Type") ?? "").includes("application/json"),
    "Expected JSON content type",
  );
  await okRes.json();

  const errRes = errorResponse(req, "UNAUTHORIZED", "Missing token", 401);
  assert(
    errRes.headers.get("Cache-Control") === "no-store, private",
    "Expected errorResponse to also set no-store, private",
  );
  const errVary = (errRes.headers.get("Vary") ?? "")
    .split(",")
    .map((v) => v.trim().toLowerCase());
  assert(
    errVary.includes("origin") && errVary.includes("authorization"),
    "Expected errorResponse Vary to include Origin and Authorization",
  );
  assert(errRes.status === 401, "Expected status 401 preserved");

  const publicRes = jsonResponse(
    req,
    { ok: true },
    200,
    undefined,
    { publicEndpoint: true },
  );
  assert(
    publicRes.headers.get("Access-Control-Allow-Origin") === "*",
    "Expected publicEndpoint wildcard CORS preserved",
  );
  assert(
    publicRes.headers.get("Cache-Control") === null,
    "Expected publicEndpoint not to force authenticated cache header",
  );

  // Comma-separated Vary in extraHeaders must split and deduplicate case-insensitively.
  const mergedRes = jsonResponse(req, { ok: true }, 200, {
    Vary: "Accept-Encoding, origin, X-Custom",
  });
  const mergedVary = (mergedRes.headers.get("Vary") ?? "")
    .split(",")
    .map((v) => v.trim());
  const lowerMerged = mergedVary.map((v) => v.toLowerCase());
  assert(
    lowerMerged.filter((v) => v === "origin").length === 1,
    `Expected single Origin token in Vary, got ${mergedRes.headers.get("Vary")}`,
  );
  assert(
    lowerMerged.includes("authorization") &&
      lowerMerged.includes("accept-encoding") &&
      lowerMerged.includes("x-custom"),
    `Expected all Vary tokens preserved, got ${mergedRes.headers.get("Vary")}`,
  );
});
