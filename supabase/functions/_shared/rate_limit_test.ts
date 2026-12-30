import type { SupabaseClient } from "@supabase/supabase-js";
import { enforceGeminiRateLimit, GEMINI_RATE_LIMITS } from "./rate_limit.ts";

function assert(condition: boolean, message: string): asserts condition {
  if (!condition) {
    throw new Error(message);
  }
}

const USER_A = "33333333-3333-4333-8333-333333333333";
const USER_B = "44444444-4444-4444-8444-444444444444";

function createInMemoryRateLimitClient(nowMsFn = () => Date.now()) {
  const counts = new Map<string, number>();

  const keyFor = (userId: string, bucket: string, windowStartSec: number) =>
    `${userId}|${bucket}|${windowStartSec}`;

  const client = {
    getCount: (userId: string, bucket: string, windowSec: number) => {
      const ws = Math.floor(nowMsFn() / 1000 / windowSec) * windowSec;
      return counts.get(keyFor(userId, bucket, ws)) ?? 0;
    },
    rpc: (fnName: string, args: Record<string, unknown>) => {
      if (fnName !== "consume_gemini_rate_limits") {
        return Promise.resolve({
          data: null,
          error: { message: "unknown rpc" },
        });
      }
      const userId = String(args.p_user_id);
      const epBucket = String(args.p_endpoint_bucket);
      const gMinLim = Number(args.p_global_min_limit);
      const gDayLim = Number(args.p_global_day_limit);
      const epLim = Number(args.p_endpoint_limit);
      const minWin = Number(args.p_minute_window_seconds);
      const dayWin = Number(args.p_day_window_seconds);

      const nowSec = nowMsFn() / 1000;
      const minStart = Math.floor(nowSec / minWin) * minWin;
      const dayStart = Math.floor(nowSec / dayWin) * dayWin;
      const minRetry = Math.max(1, Math.ceil(minStart + minWin - nowSec));
      const dayRetry = Math.max(1, Math.ceil(dayStart + dayWin - nowSec));

      const kMin = keyFor(userId, "gemini_user_min", minStart);
      const kDay = keyFor(userId, "gemini_user_day", dayStart);
      const kEp = keyFor(userId, epBucket, minStart);

      const cMin = counts.get(kMin) ?? 0;
      const cDay = counts.get(kDay) ?? 0;
      const cEp = counts.get(kEp) ?? 0;

      let blockedBucket: string | null = null;
      let blockedCount = 0;
      let maxRetry = 0;

      if (cDay >= gDayLim) {
        blockedBucket = "gemini_user_day";
        blockedCount = cDay;
        maxRetry = dayRetry;
      }
      if (cMin >= gMinLim && minRetry >= maxRetry) {
        blockedBucket = "gemini_user_min";
        blockedCount = cMin;
        maxRetry = minRetry;
      }
      if (cEp >= epLim && minRetry >= maxRetry) {
        blockedBucket = epBucket;
        blockedCount = cEp;
        maxRetry = minRetry;
      }

      if (blockedBucket) {
        return Promise.resolve({
          data: [{
            allowed: false,
            blocked_bucket: blockedBucket,
            current_count: blockedCount,
            retry_after_seconds: maxRetry,
          }],
          error: null,
        });
      }

      counts.set(kMin, cMin + 1);
      counts.set(kDay, cDay + 1);
      counts.set(kEp, cEp + 1);

      return Promise.resolve({
        data: [{
          allowed: true,
          blocked_bucket: null,
          current_count: cEp + 1,
          retry_after_seconds: 0,
        }],
        error: null,
      });
    },
  };

  return client as unknown as SupabaseClient & {
    getCount: (userId: string, bucket: string, windowSec: number) => number;
  };
}

Deno.test("enforceGeminiRateLimit charges both global buckets and endpoint bucket with exact limits", async () => {
  const client = createInMemoryRateLimitClient(() => 1_700_000_000_000);
  const req = new Request("http://localhost/functions/v1/documents/extract", {
    method: "POST",
    headers: { Origin: "http://localhost:3000" },
  });

  // First 10 extract requests allowed.
  for (let i = 0; i < GEMINI_RATE_LIMITS.endpointLimits.gemini_extract; i++) {
    const res = await enforceGeminiRateLimit(
      req,
      client,
      USER_A,
      "gemini_extract",
    );
    assert(res === null, `Request ${i + 1} should be allowed`);
  }

  // 11th extract request blocked with 429 + Retry-After, counters NOT inflated.
  const blockedRes = await enforceGeminiRateLimit(
    req,
    client,
    USER_A,
    "gemini_extract",
  );
  assert(blockedRes !== null && blockedRes.status === 429, "Expected 429");
  assert(
    blockedRes.headers.get("Access-Control-Allow-Origin") ===
      "http://localhost:3000",
    "Expected strict CORS header on 429",
  );
  const retryAfter = Number(blockedRes.headers.get("Retry-After"));
  assert(
    Number.isInteger(retryAfter) && retryAfter >= 1 && retryAfter <= 60,
    `Unexpected Retry-After: ${retryAfter}`,
  );
  const body = await blockedRes.json();
  assert(body.error.code === "RATE_LIMITED", "Expected RATE_LIMITED");
  assert(
    body.error.details?.bucket === "gemini_extract",
    `Expected gemini_extract bucket, got ${body.error.details?.bucket}`,
  );
  assert(
    client.getCount(USER_A, "gemini_extract", 60) === 10 &&
      client.getCount(USER_A, "gemini_user_min", 60) === 10 &&
      client.getCount(USER_A, "gemini_user_day", 86400) === 10,
    "Blocked request must NOT inflate any counter",
  );

  // User A still has 10 global-minute slots left for assistant.
  for (let i = 0; i < 10; i++) {
    const res = await enforceGeminiRateLimit(
      req,
      client,
      USER_A,
      "gemini_assistant",
    );
    assert(res === null, `Assistant request ${i + 1} should be allowed`);
  }

  // 21st global request in the same minute blocked by gemini_user_min.
  const globalBlocked = await enforceGeminiRateLimit(
    req,
    client,
    USER_A,
    "gemini_assistant",
  );
  assert(
    globalBlocked !== null && globalBlocked.status === 429,
    "Expected 429 from global minute limit",
  );
  const globalBody = await globalBlocked.json();
  assert(
    globalBody.error.details?.bucket === "gemini_user_min",
    `Expected gemini_user_min, got ${globalBody.error.details?.bucket}`,
  );

  // User B is completely independent.
  const userBRes = await enforceGeminiRateLimit(
    req,
    client,
    USER_B,
    "gemini_extract",
  );
  assert(userBRes === null, "User B must not be affected by User A");
});

Deno.test("enforceGeminiRateLimit rolls over cleanly at window boundary", async () => {
  let nowMs = 1_700_000_040_000;
  const client = createInMemoryRateLimitClient(() => nowMs);
  const req = new Request("http://localhost/functions/v1/assistant", {
    method: "POST",
  });

  for (let i = 0; i < 15; i++) {
    assert(
      (await enforceGeminiRateLimit(
        req,
        client,
        USER_A,
        "gemini_assistant",
      )) ===
        null,
      `Expected assistant call ${i + 1} allowed`,
    );
  }
  const blocked = await enforceGeminiRateLimit(
    req,
    client,
    USER_A,
    "gemini_assistant",
  );
  assert(blocked !== null && blocked.status === 429, "Expected 429");

  // Advance past the 60s window boundary.
  nowMs += 60_000;
  const afterRollover = await enforceGeminiRateLimit(
    req,
    client,
    USER_A,
    "gemini_assistant",
  );
  assert(afterRollover === null, "Expected allowed after minute rollover");
});

Deno.test("enforceGeminiRateLimit fails closed with 503 RATE_LIMIT_UNAVAILABLE on RPC error, throw, or malformed payload", async () => {
  const req = new Request("http://localhost/functions/v1/analyze", {
    method: "POST",
  });

  const errorClient = {
    rpc: () =>
      Promise.resolve({ data: null, error: { message: "db unavailable" } }),
  } as unknown as SupabaseClient;
  const r1 = await enforceGeminiRateLimit(
    req,
    errorClient,
    USER_A,
    "gemini_extract",
  );
  assert(r1 !== null && r1.status === 503, "Expected 503 on RPC error");
  assert(
    (await r1.json()).error.code === "RATE_LIMIT_UNAVAILABLE",
    "Expected RATE_LIMIT_UNAVAILABLE",
  );

  const throwingClient = {
    rpc: () => Promise.reject(new Error("connection dropped")),
  } as unknown as SupabaseClient;
  const r2 = await enforceGeminiRateLimit(
    req,
    throwingClient,
    USER_A,
    "gemini_extract",
  );
  assert(r2 !== null && r2.status === 503, "Expected 503 on RPC throw");

  const malformedClient = {
    rpc: () => Promise.resolve({ data: [{}], error: null }),
  } as unknown as SupabaseClient;
  const r3 = await enforceGeminiRateLimit(
    req,
    malformedClient,
    USER_A,
    "gemini_extract",
  );
  assert(
    r3 !== null && r3.status === 503,
    "Expected 503 on malformed RPC response",
  );
});
