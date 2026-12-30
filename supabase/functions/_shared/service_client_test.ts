import type { SupabaseClient, User } from "@supabase/supabase-js";
import type { AuthenticatedContext } from "./auth.ts";
import {
  assertOwnedApplication,
  assertOwnedDocument,
  createServiceRoleClient,
} from "./service_client.ts";

function assert(condition: boolean, message: string): asserts condition {
  if (!condition) {
    throw new Error(message);
  }
}

Deno.test("createServiceRoleClient fails closed when SUPABASE_SERVICE_ROLE_KEY is missing", () => {
  const prevUrl = Deno.env.get("SUPABASE_URL");
  const prevKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  Deno.env.set("SUPABASE_URL", "http://127.0.0.1:54321");
  Deno.env.delete("SUPABASE_SERVICE_ROLE_KEY");

  let threw = false;
  try {
    createServiceRoleClient();
  } catch (err) {
    threw = true;
    assert(
      err instanceof Error &&
        err.message.includes("SUPABASE_SERVICE_ROLE_KEY"),
      "Expected missing SUPABASE_SERVICE_ROLE_KEY error",
    );
  } finally {
    if (prevUrl === undefined) Deno.env.delete("SUPABASE_URL");
    else Deno.env.set("SUPABASE_URL", prevUrl);
    if (prevKey !== undefined) {
      Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", prevKey);
    }
  }

  assert(threw, "Expected createServiceRoleClient to throw without secret");
});

Deno.test("assertOwnedApplication rejects unowned or missing applications", async () => {
  const mockSupabase = {
    from: () => ({
      select: () => ({
        eq: () => ({
          eq: () => ({
            maybeSingle: () => Promise.resolve({ data: null, error: null }),
          }),
        }),
      }),
    }),
  } as unknown as SupabaseClient;

  const authCtx: AuthenticatedContext = {
    user: { id: "user-123" } as User,
    userId: "user-123",
    supabase: mockSupabase,
    accessToken: "jwt",
  };

  let threw = false;
  try {
    await assertOwnedApplication(authCtx, "app-other");
  } catch {
    threw = true;
  }

  assert(threw, "Expected assertOwnedApplication to reject unowned app");
});

Deno.test("assertOwnedDocument returns verified document metadata for owner", async () => {
  const mockSupabase = {
    from: () => ({
      select: () => ({
        eq: () => ({
          eq: () => ({
            maybeSingle: () =>
              Promise.resolve({
                data: {
                  id: "doc-1",
                  application_id: "app-1",
                  storage_path: "user-123/app-1/passport.pdf",
                },
                error: null,
              }),
          }),
        }),
      }),
    }),
  } as unknown as SupabaseClient;

  const authCtx: AuthenticatedContext = {
    user: { id: "user-123" } as User,
    userId: "user-123",
    supabase: mockSupabase,
    accessToken: "jwt",
  };

  const doc = await assertOwnedDocument(authCtx, "doc-1");
  assert(doc.id === "doc-1", "Expected verified document id");
  assert(doc.application_id === "app-1", "Expected verified application_id");
});
