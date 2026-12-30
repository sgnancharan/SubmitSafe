import { handleCorsPreflight } from "../_shared/cors.ts";
import { errorResponse, jsonResponse } from "../_shared/response.ts";

export interface HealthResponse {
  status: "ok";
  service: "submitsafe-edge";
  function: "health";
  version: string;
  timestamp: string;
}

const SERVICE_VERSION = "0.1.0";
const PUBLIC_CORS = { publicEndpoint: true } as const;

/**
 * Handles requests to the public, unauthenticated health Edge Function.
 * Supports OPTIONS (CORS preflight) and GET (liveness payload without exposing config/secrets).
 */
export function handleHealthRequest(req: Request): Response {
  const preflight = handleCorsPreflight(req, PUBLIC_CORS);
  if (preflight) {
    return preflight;
  }

  if (req.method !== "GET") {
    return errorResponse(
      req,
      "METHOD_NOT_ALLOWED",
      `Method ${req.method} is not allowed. Use GET.`,
      405,
      undefined,
      PUBLIC_CORS,
    );
  }

  const payload: HealthResponse = {
    status: "ok",
    service: "submitsafe-edge",
    function: "health",
    version: SERVICE_VERSION,
    timestamp: new Date().toISOString(),
  };

  return jsonResponse(
    req,
    payload,
    200,
    { "Cache-Control": "no-store" },
    PUBLIC_CORS,
  );
}
