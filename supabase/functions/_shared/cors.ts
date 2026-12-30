const DEFAULT_ALLOWED_ORIGINS = [
  "https://submitsafe.coded.in.net",
  "https://submitsafe-sgnancharans-projects.vercel.app",
  "http://localhost:3000",
  "http://127.0.0.1:3000",
];

const BASE_CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
};

export interface CorsOptions {
  /**
   * Set true ONLY for intentionally public, unauthenticated endpoints (e.g. /health).
   * Authenticated endpoints must keep this false so wildcard origins are never granted.
   */
  publicEndpoint?: boolean;
}

function normalizeOrigin(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed === "*") {
    return null;
  }

  try {
    return new URL(trimmed).origin;
  } catch {
    return trimmed.replace(/\/+$/, "");
  }
}

/**
 * Parses comma-separated ALLOWED_ORIGINS from the runtime environment,
 * normalizing origins and falling back to local Next.js origins when unset.
 */
export function getAllowedOrigins(): string[] {
  const raw = Deno.env.get("ALLOWED_ORIGINS");
  if (!raw || raw.trim().length === 0) {
    return DEFAULT_ALLOWED_ORIGINS;
  }

  return raw
    .split(",")
    .map(normalizeOrigin)
    .filter((origin): origin is string => origin !== null && origin.length > 0);
}

/**
 * Resolves CORS headers for the incoming request.
 * Authenticated endpoints reflect only allowlisted origins; never `*`.
 */
export function getCorsHeaders(
  req: Request,
  options: CorsOptions = {},
): Record<string, string> {
  if (options.publicEndpoint) {
    return {
      ...BASE_CORS_HEADERS,
      "Access-Control-Allow-Origin": "*",
    };
  }

  const requestOrigin = req.headers.get("Origin");
  const allowedOrigins = getAllowedOrigins();

  if (requestOrigin && allowedOrigins.includes(requestOrigin)) {
    return {
      ...BASE_CORS_HEADERS,
      "Access-Control-Allow-Origin": requestOrigin,
      Vary: "Origin",
    };
  }

  return {
    ...BASE_CORS_HEADERS,
    Vary: "Origin",
  };
}

/**
 * Responds to CORS preflight requests, returning null for all other methods.
 */
export function handleCorsPreflight(
  req: Request,
  options: CorsOptions = {},
): Response | null {
  if (req.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: {
        ...getCorsHeaders(req, options),
        "Access-Control-Max-Age": "86400",
      },
    });
  }
  return null;
}
