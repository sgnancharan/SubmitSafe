import type { SupabaseClient, User } from "@supabase/supabase-js";
import { extractBearerToken, requireAuthenticatedUser } from "./auth.ts";

function assert(condition: boolean, message: string): asserts condition {
  if (!condition) {
    throw new Error(message);
  }
}

Deno.test("extractBearerToken parses valid Bearer header", () => {
  const req = new Request("http://localhost/functions/v1/applications", {
    headers: { Authorization: "Bearer test.jwt.token" },
  });
  assert(
    extractBearerToken(req) === "test.jwt.token",
    "Expected extracted JWT token",
  );
});

Deno.test("extractBearerToken rejects missing or non-Bearer headers", () => {
  const missing = new Request("http://localhost/functions/v1/applications");
  const basic = new Request("http://localhost/functions/v1/applications", {
    headers: { Authorization: "Basic abc123" },
  });

  assert(extractBearerToken(missing) === null, "Expected null when missing");
  assert(extractBearerToken(basic) === null, "Expected null for Basic auth");
});

Deno.test("requireAuthenticatedUser rejects missing Authorization with 401", async () => {
  const req = new Request("http://localhost/functions/v1/applications", {
    method: "POST",
    headers: { Origin: "http://localhost:3000" },
  });

  const result = await requireAuthenticatedUser(req);
  assert(!result.ok, "Expected auth failure");
  assert(result.response.status === 401, "Expected 401 status");
  assert(
    result.response.headers.get("Access-Control-Allow-Origin") ===
      "http://localhost:3000",
    "Expected allowlisted origin CORS header on 401 response",
  );
});

Deno.test("requireAuthenticatedUser derives userId strictly from verified user", async () => {
  const prevUrl = Deno.env.get("SUPABASE_URL");
  const prevKey = Deno.env.get("SUPABASE_ANON_KEY");
  Deno.env.set("SUPABASE_URL", "http://127.0.0.1:54321");
  Deno.env.set("SUPABASE_ANON_KEY", "test-anon-key");

  try {
    const fakeUser = { id: "user-uuid-verified" } as User;
    const mockClient = {
      auth: {
        getUser: (jwt?: string) =>
          Promise.resolve({
            data: { user: jwt === "valid.jwt" ? fakeUser : null },
            error: jwt === "valid.jwt" ? null : new Error("Invalid token"),
          }),
      },
    } as unknown as SupabaseClient;

    const req = new Request("http://localhost/functions/v1/applications", {
      method: "POST",
      headers: { Authorization: "Bearer valid.jwt" },
      body: JSON.stringify({ user_id: "attacker-supplied-id" }),
    });

    const result = await requireAuthenticatedUser(req, () => mockClient);
    assert(result.ok, "Expected auth success");
    assert(
      result.context.userId === "user-uuid-verified",
      "Expected userId from verified JWT user",
    );
  } finally {
    if (prevUrl === undefined) Deno.env.delete("SUPABASE_URL");
    else Deno.env.set("SUPABASE_URL", prevUrl);
    if (prevKey === undefined) Deno.env.delete("SUPABASE_ANON_KEY");
    else Deno.env.set("SUPABASE_ANON_KEY", prevKey);
  }
});
