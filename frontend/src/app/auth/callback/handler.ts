import type { EmailOtpType } from "@supabase/supabase-js";
import { sanitizeNextPath } from "../../../lib/supabase/auth-helpers";

export { sanitizeNextPath };

const ALLOWED_OTP_TYPES = new Set<EmailOtpType>([
  "signup",
  "email",
  "recovery",
  "invite",
  "email_change",
  "magiclink",
]);

const SAFE_ERROR_CODES = new Set<string>([
  "access_denied",
  "otp_expired",
  "auth_callback_failed",
]);

export interface AuthCallbackClient {
  auth: {
    exchangeCodeForSession(code: string): Promise<{ error: unknown }>;
    verifyOtp(params: {
      type: EmailOtpType;
      token_hash: string;
    }): Promise<{ error: unknown }>;
  };
}

/**
 * Resolves the redirect origin safely for both local development and proxied
 * production deployments without trusting malformed host headers.
 */
export function resolveRedirectOrigin(
  requestUrl: URL,
  headers: Headers,
  isDev: boolean,
): string {
  if (isDev) {
    return requestUrl.origin;
  }

  const forwardedHost = headers.get("x-forwarded-host")?.split(",")[0]?.trim();
  if (forwardedHost && /^[a-z0-9.-]+(?::\d+)?$/i.test(forwardedHost)) {
    const protoHeader = headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
    const protocol = protoHeader === "http" ? "http" : "https";
    return `${protocol}://${forwardedHost}`;
  }

  return requestUrl.origin;
}

function redirectNoStore(target: URL): Response {
  return new Response(null, {
    status: 307,
    headers: {
      Location: target.toString(),
      "Cache-Control": "no-store",
    },
  });
}

function buildErrorRedirect(origin: string, rawCode: string | null): Response {
  const safeCode =
    rawCode && SAFE_ERROR_CODES.has(rawCode) ? rawCode : "auth_callback_failed";
  const target = new URL("/login", origin);
  target.searchParams.set("auth_error", safeCode);
  return redirectNoStore(target);
}

/**
 * Handles Supabase Auth PKCE `code` exchanges and email `token_hash`
 * verifications without exposing tokens, secrets, or raw error messages.
 */
export async function handleAuthCallback(
  request: Request,
  createClientFn: () => Promise<AuthCallbackClient>,
  isDev = process.env.NODE_ENV === "development",
): Promise<Response> {
  const requestUrl = new URL(request.url);
  const origin = resolveRedirectOrigin(requestUrl, request.headers, isDev);
  const safeNext = sanitizeNextPath(
    requestUrl.searchParams.get("next"),
    "/dashboard",
  );

  const providerError = requestUrl.searchParams.get("error");
  if (providerError) {
    return buildErrorRedirect(origin, providerError);
  }

  const code = requestUrl.searchParams.get("code");
  const tokenHash = requestUrl.searchParams.get("token_hash");
  const rawType = requestUrl.searchParams.get("type");

  try {
    if (code) {
      const supabase = await createClientFn();
      const { error } = await supabase.auth.exchangeCodeForSession(code);
      if (!error) {
        return redirectNoStore(new URL(safeNext, origin));
      }
      return buildErrorRedirect(origin, "auth_callback_failed");
    }

    if (
      tokenHash &&
      rawType &&
      ALLOWED_OTP_TYPES.has(rawType as EmailOtpType)
    ) {
      const supabase = await createClientFn();
      const { error } = await supabase.auth.verifyOtp({
        type: rawType as EmailOtpType,
        token_hash: tokenHash,
      });
      if (!error) {
        return redirectNoStore(new URL(safeNext, origin));
      }
      return buildErrorRedirect(
        origin,
        rawType === "signup" || rawType === "email"
          ? "otp_expired"
          : "auth_callback_failed",
      );
    }
  } catch {
    return buildErrorRedirect(origin, "auth_callback_failed");
  }

  return buildErrorRedirect(origin, "auth_callback_failed");
}
