import {
  createClient,
  type SupabaseClient,
  type User,
} from "@supabase/supabase-js";
import { getRequiredEnv } from "./env.ts";
import { errorResponse } from "./response.ts";

export interface AuthenticatedContext {
  user: User;
  /** Verified user UUID derived strictly from Supabase Auth, never from request payloads. */
  userId: string;
  /** User-scoped Supabase client enforcing Row Level Security (RLS). */
  supabase: SupabaseClient;
  accessToken: string;
}

export type AuthResult =
  | { ok: true; context: AuthenticatedContext }
  | { ok: false; response: Response };

/**
 * Extracts a Bearer token from the Authorization header.
 */
export function extractBearerToken(req: Request): string | null {
  const authHeader = req.headers.get("Authorization")?.trim();
  if (!authHeader) {
    return null;
  }

  const match = /^Bearer\s+(.+)$/i.exec(authHeader);
  if (!match) {
    return null;
  }

  const token = match[1].trim();
  return token.length > 0 ? token : null;
}

export type CreateUserClientFn = (
  supabaseUrl: string,
  supabaseAnonKey: string,
  authHeader: string,
) => SupabaseClient;

function defaultCreateUserClient(
  supabaseUrl: string,
  supabaseAnonKey: string,
  authHeader: string,
): SupabaseClient {
  return createClient(supabaseUrl, supabaseAnonKey, {
    global: {
      headers: { Authorization: authHeader },
    },
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}

/**
 * Verifies the caller's Supabase Auth JWT and returns an RLS-scoped client.
 * All application, document, verification, and report functions must call this
 * and derive user identity exclusively from `context.userId`.
 */
export async function requireAuthenticatedUser(
  req: Request,
  createUserClient: CreateUserClientFn = defaultCreateUserClient,
): Promise<AuthResult> {
  const token = extractBearerToken(req);
  if (!token) {
    return {
      ok: false,
      response: errorResponse(
        req,
        "UNAUTHORIZED",
        "Missing or invalid Bearer Authorization header.",
        401,
      ),
    };
  }

  let supabaseUrl: string;
  let supabaseAnonKey: string;
  try {
    supabaseUrl = getRequiredEnv("SUPABASE_URL");
    supabaseAnonKey = getRequiredEnv("SUPABASE_ANON_KEY");
  } catch {
    return {
      ok: false,
      response: errorResponse(
        req,
        "SERVER_MISCONFIGURED",
        "Supabase runtime environment variables are not configured.",
        500,
      ),
    };
  }

  const supabase = createUserClient(
    supabaseUrl,
    supabaseAnonKey,
    `Bearer ${token}`,
  );

  const { data, error } = await supabase.auth.getUser(token);
  if (error || !data.user) {
    return {
      ok: false,
      response: errorResponse(
        req,
        "UNAUTHORIZED",
        "Invalid or expired authentication token.",
        401,
      ),
    };
  }

  return {
    ok: true,
    context: {
      user: data.user,
      userId: data.user.id,
      supabase,
      accessToken: token,
    },
  };
}
