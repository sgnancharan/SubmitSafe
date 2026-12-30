import type { SupabaseClient } from "@supabase/supabase-js";
import { errorResponse, jsonResponse } from "./response.ts";

export type GeminiEndpointBucket = "gemini_assistant" | "gemini_extract";

export const GEMINI_RATE_LIMITS = {
  globalMinuteLimit: 20,
  globalDayLimit: 200,
  minuteWindowSeconds: 60,
  dayWindowSeconds: 86_400,
  endpointLimits: {
    gemini_assistant: 15,
    gemini_extract: 10,
  } satisfies Record<GeminiEndpointBucket, number>,
} as const;

export interface RateLimitCheckResult {
  allowed: boolean;
  blockedBucket: string | null;
  currentCount: number;
  retryAfterSeconds: number;
}

export interface RateLimitConfig {
  globalMinuteLimit?: number;
  globalDayLimit?: number;
  endpointLimit?: number;
  minuteWindowSeconds?: number;
  dayWindowSeconds?: number;
}

export type RateLimitEnforceFn = (
  req: Request,
  serviceClient: SupabaseClient,
  userId: string,
  endpointBucket: GeminiEndpointBucket,
) => Promise<Response | null>;

/**
 * Atomically checks and consumes all applicable Gemini rate-limit buckets for
 * a verified user via the `service_role`-only `consume_gemini_rate_limits` RPC.
 *
 * Returns `null` when allowed, `429 RATE_LIMITED` (with `Retry-After`) when a
 * bucket limit is reached, or `503 RATE_LIMIT_UNAVAILABLE` if verification fails.
 */
export async function enforceGeminiRateLimit(
  req: Request,
  serviceClient: SupabaseClient,
  userId: string,
  endpointBucket: GeminiEndpointBucket,
  config: RateLimitConfig = {},
): Promise<Response | null> {
  const globalMinuteLimit = config.globalMinuteLimit ??
    GEMINI_RATE_LIMITS.globalMinuteLimit;
  const globalDayLimit = config.globalDayLimit ??
    GEMINI_RATE_LIMITS.globalDayLimit;
  const endpointLimit = config.endpointLimit ??
    GEMINI_RATE_LIMITS.endpointLimits[endpointBucket];
  const minuteWindowSeconds = config.minuteWindowSeconds ??
    GEMINI_RATE_LIMITS.minuteWindowSeconds;
  const dayWindowSeconds = config.dayWindowSeconds ??
    GEMINI_RATE_LIMITS.dayWindowSeconds;

  let data: unknown;
  let error: unknown;
  try {
    const res = await serviceClient.rpc("consume_gemini_rate_limits", {
      p_user_id: userId,
      p_endpoint_bucket: endpointBucket,
      p_global_min_limit: globalMinuteLimit,
      p_global_day_limit: globalDayLimit,
      p_endpoint_limit: endpointLimit,
      p_minute_window_seconds: minuteWindowSeconds,
      p_day_window_seconds: dayWindowSeconds,
    });
    data = res.data;
    error = res.error;
  } catch {
    return errorResponse(
      req,
      "RATE_LIMIT_UNAVAILABLE",
      "Rate-limit protection is temporarily unavailable. Please retry shortly.",
      503,
      { retryable: true },
    );
  }

  if (error) {
    return errorResponse(
      req,
      "RATE_LIMIT_UNAVAILABLE",
      "Rate-limit protection is temporarily unavailable. Please retry shortly.",
      503,
      { retryable: true },
    );
  }

  const row = (Array.isArray(data) ? data[0] : data) as
    | {
      allowed?: unknown;
      blocked_bucket?: unknown;
      current_count?: unknown;
      retry_after_seconds?: unknown;
    }
    | null
    | undefined;

  if (!row || typeof row.allowed !== "boolean") {
    return errorResponse(
      req,
      "RATE_LIMIT_UNAVAILABLE",
      "Rate-limit protection returned an unexpected response. Please retry shortly.",
      503,
      { retryable: true },
    );
  }

  if (row.allowed) {
    return null;
  }

  const rawRetry = Number(row.retry_after_seconds);
  const retryAfterSeconds = Number.isFinite(rawRetry) && rawRetry >= 1
    ? Math.ceil(rawRetry)
    : minuteWindowSeconds;
  const bucket = typeof row.blocked_bucket === "string"
    ? row.blocked_bucket
    : endpointBucket;

  return jsonResponse(
    req,
    {
      error: {
        code: "RATE_LIMITED",
        message: "Too many AI requests. Please wait before trying again.",
        details: {
          retryable: true,
          retryAfterSeconds,
          bucket,
        },
      },
      timestamp: new Date().toISOString(),
    },
    429,
    { "Retry-After": String(retryAfterSeconds) },
  );
}
