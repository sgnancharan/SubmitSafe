import { type CorsOptions, getCorsHeaders } from "./cors.ts";

export interface ApiErrorPayload {
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
  timestamp: string;
}

/**
 * Builds a JSON response with resolved CORS and content-type headers.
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

  if (extraHeaders) {
    new Headers(extraHeaders).forEach((value, key) => {
      headers.set(key, value);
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
