"use client";

import { createSubmitSafeEdgeClient } from "@/lib/api/edge-client";
import { createClient } from "@/lib/supabase/client";

/**
 * Returns a typed Edge API client wired to the current browser Supabase session.
 */
export function getBrowserEdgeClient() {
  const supabase = createClient();

  return createSubmitSafeEdgeClient({
    getAccessToken: async () => {
      const { data } = await supabase.auth.getSession();
      return data.session?.access_token ?? null;
    },
  });
}
