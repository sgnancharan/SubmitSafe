import { getCorsHeaders, handleCorsPreflight } from "./cors.ts";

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
