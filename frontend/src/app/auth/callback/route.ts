import { createClient } from "@/lib/supabase/server";
import { handleAuthCallback } from "./handler";

/**
 * Handles PKCE code exchange and email verification callbacks from Supabase Auth.
 */
export async function GET(request: Request) {
  return handleAuthCallback(request, createClient);
}
