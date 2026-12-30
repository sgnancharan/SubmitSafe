import { createBrowserClient } from "@supabase/ssr";
import { getSupabasePublicEnv } from "./env";

/**
 * Creates a cookie-backed Supabase browser client configured with PKCE.
 * Only uses public NEXT_PUBLIC_* environment variables.
 */
export function createClient() {
  const { url, anonKey } = getSupabasePublicEnv();

  return createBrowserClient(url, anonKey, {
    auth: {
      flowType: "pkce",
    },
  });
}
