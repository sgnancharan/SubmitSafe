import { type CorsOptions, getCorsHeaders } from "./cors.ts";

export interface ApiErrorPayload {
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
  timestamp: string;
}

function mergeVaryHeaders(
  existing: string | null,
  required: string[],
): string {
  const seen = new Set<string>();
  const result: string[] = [];

  for (const rawList of [existing ?? "", ...required]) {
    for (const part of rawList.split(",")) {
      const trimmed = part.trim();
      if (!trimmed) continue;
      const key = trimmed.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        result.push(trimmed);
      }
    }
  }

  return result.join(", ");
}

/**
 * Builds a JSON response with resolved CORS and content-type headers.
 * Authenticated endpoints automatically emit `Cache-Control: no-store, private`
 * and `Vary: Origin, Authorization` so user-scoped responses cannot be cached
 * across accounts.
 */
export function jsonResponse<T>(
  req: Request,
  data: T,
  status = 200,
  extraHeaders?: HeadersInit,
  corsOptions: CorsOptions = {},
): Response {
  const headers = new Headers(getCorsHeaders(req, corsOptions));
  headers.set("Content-Type", "application/json; charset=utf-8");

  if (!corsOptions.publicEndpoint) {
    headers.set("Cache-Control", "no-store, private");
    headers.set(
      "Vary",
      mergeVaryHeaders(headers.get("Vary"), ["Origin", "Authorization"]),
    );
  }

  if (extraHeaders) {
    new Headers(extraHeaders).forEach((value, key) => {
      if (key.toLowerCase() === "vary") {
        headers.set("Vary", mergeVaryHeaders(headers.get("Vary"), [value]));
      } else {
        headers.set(key, value);
      }
    });
  }

  return new Response(JSON.stringify(data), {
    status,
    headers,
  });
}

/**
 * Builds a standardized JSON error response matching the SUBMITSAFE API contract.
 */
export function errorResponse(
  req: Request,
  code: string,
  message: string,
  status = 400,
  details?: unknown,
  corsOptions: CorsOptions = {},
): Response {
  const payload: ApiErrorPayload = {
    error: details !== undefined
      ? { code, message, details }
      : { code, message },
    timestamp: new Date().toISOString(),
  };

  return jsonResponse(req, payload, status, undefined, corsOptions);
}
