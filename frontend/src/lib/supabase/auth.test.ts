import type { SupabaseClient } from "@supabase/supabase-js";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { registerWithPreviewCode } from "./auth";
import {
  buildAuthCallbackUrl,
  computeCooldownRemainingSeconds,
  normalizeEmailOtpToken,
  normalizePreviewRegistrationCode,
  parseCooldownSecondsFromError,
  resolveVerifyOtpType,
  validateLoginInput,
  validatePasswordResetInput,
  validatePreviewRegistrationInput,
  validateSignupInput,
} from "./auth-helpers";

describe("normalizeEmailOtpToken & resolveVerifyOtpType", () => {
  it("accepts 8-digit OTP codes and rejects invalid lengths or characters", () => {
    assert.equal(normalizeEmailOtpToken(" 12345678 "), "12345678");
    assert.equal(normalizeEmailOtpToken("123456"), null);
    assert.equal(normalizeEmailOtpToken("1234567a"), null);
    assert.equal(normalizeEmailOtpToken(""), null);
  });

  it("defaults OTP verification type to signup while allowing explicit email or recovery", () => {
    assert.equal(resolveVerifyOtpType(null), "signup");
    assert.equal(resolveVerifyOtpType("unknown"), "signup");
    assert.equal(resolveVerifyOtpType("email"), "email");
    assert.equal(resolveVerifyOtpType("recovery"), "recovery");
  });
});

describe("buildAuthCallbackUrl", () => {
  it("builds callback URL and rejects unsafe next values", () => {
    assert.equal(
      buildAuthCallbackUrl("http://localhost:3000"),
      "http://localhost:3000/auth/callback",
    );
    assert.equal(
      buildAuthCallbackUrl("http://localhost:3000", "/dashboard"),
      "http://localhost:3000/auth/callback?next=%2Fdashboard",
    );
    assert.equal(
      buildAuthCallbackUrl("http://localhost:3000", "//evil.example"),
      "http://localhost:3000/auth/callback",
    );
  });
});

describe("validateSignupInput", () => {
  it("requires valid full name, email, strong password, and matching confirmation", () => {
    const invalid = validateSignupInput({
      fullName: "A",
      email: "not-an-email",
      password: "short",
      confirmPassword: "different",
    });
    assert.ok(invalid.fullName);
    assert.ok(invalid.email);
    assert.ok(invalid.password);
    assert.ok(invalid.confirmPassword);

    const valid = validateSignupInput({
      fullName: "Alex Rivera",
      email: "alex@university.edu",
      password: "Password123",
      confirmPassword: "Password123",
    });
    assert.deepEqual(valid, {});
  });
});

describe("validateLoginInput", () => {
  it("validates login email and non-empty password", () => {
    const invalid = validateLoginInput({ email: "", password: "" });
    assert.ok(invalid.email);
    assert.ok(invalid.password);

    const valid = validateLoginInput({
      email: "alex@university.edu",
      password: "Password123",
    });
    assert.deepEqual(valid, {});
  });
});

describe("validatePasswordResetInput", () => {
  it("enforces password complexity and matching confirmation", () => {
    const weak = validatePasswordResetInput({
      password: "onlyletters",
      confirmPassword: "onlyletters",
    });
    assert.ok(weak.password);

    const mismatch = validatePasswordResetInput({
      password: "Password123",
      confirmPassword: "Password456",
    });
    assert.ok(mismatch.confirmPassword);

    const valid = validatePasswordResetInput({
      password: "Password123",
      confirmPassword: "Password123",
    });
    assert.deepEqual(valid, {});
  });
});

describe("resend cooldown helpers", () => {
  it("computes remaining seconds over a 60s window and parses Supabase rate-limit errors", () => {
    const sentAt = 1_000_000;
    assert.equal(
      computeCooldownRemainingSeconds(sentAt, sentAt + 15_000),
      45,
    );
    assert.equal(
      computeCooldownRemainingSeconds(sentAt, sentAt + 65_000),
      0,
    );
    assert.equal(computeCooldownRemainingSeconds(null, sentAt), 0);

    assert.equal(
      parseCooldownSecondsFromError(
        "For security purposes, you can only request this after 42 seconds.",
      ),
      42,
    );
    assert.equal(parseCooldownSecondsFromError("Invalid login credentials"), null);
  });
});

describe("preview registration code helpers", () => {
  it("accepts only 6-digit codes and validates all registration fields", () => {
    assert.equal(normalizePreviewRegistrationCode(" 000000 "), "000000");
    assert.equal(normalizePreviewRegistrationCode("00000"), null);
    assert.equal(normalizePreviewRegistrationCode("0000000"), null);
    assert.equal(normalizePreviewRegistrationCode("00000a"), null);

    const invalid = validatePreviewRegistrationInput({
      fullName: "Alex Rivera",
      email: "alex@university.edu",
      password: "Password123",
      confirmPassword: "Password123",
      registrationCode: "1234",
    });
    assert.ok(invalid.registrationCode);

    const valid = validatePreviewRegistrationInput({
      fullName: "Alex Rivera",
      email: "alex@university.edu",
      password: "Password123",
      confirmPassword: "Password123",
      registrationCode: "000000",
    });
    assert.deepEqual(valid, {});
  });
});

describe("registerWithPreviewCode", () => {
  const publicEnv = {
    url: "https://example.supabase.co",
    anonKey: "public-anon-key",
  };

  function makeMockClient(signInError: { message: string } | null = null) {
    const calls: Array<{ email: string; password: string }> = [];
    const client = {
      auth: {
        async signInWithPassword(creds: { email: string; password: string }) {
          calls.push(creds);
          return { data: { session: signInError ? null : {} }, error: signInError };
        },
      },
    } as unknown as SupabaseClient;
    return { client, calls };
  }

  it("posts to preview-register with public anon key only and signs in on 201", async () => {
    let seenUrl = "";
    let seenHeaders: HeadersInit | undefined;
    let seenBody: Record<string, unknown> = {};

    const fetchImpl: typeof fetch = async (input, init) => {
      seenUrl = String(input);
      seenHeaders = init?.headers;
      seenBody = JSON.parse(String(init?.body ?? "{}"));
      return new Response(
        JSON.stringify({
          ok: true,
          user: { id: "u1", email: "alex@university.edu" },
          previewShortcut: true,
        }),
        { status: 201, headers: { "Content-Type": "application/json" } },
      );
    };

    const { client, calls } = makeMockClient();
    const res = await registerWithPreviewCode(
      {
        fullName: " Alex Rivera ",
        email: " Alex@University.edu ",
        password: "Password123",
        confirmPassword: "Password123",
        registrationCode: "000000",
      },
      { client, fetchImpl, publicEnv },
    );

    assert.equal(res.ok, true);
    assert.equal(
      seenUrl,
      "https://example.supabase.co/functions/v1/preview-register",
    );
    const headers = seenHeaders as Record<string, string>;
    assert.equal(headers.apikey, "public-anon-key");
    assert.equal("Authorization" in headers, false);
    assert.equal(seenBody.email, "alex@university.edu");
    assert.equal(seenBody.registrationCode, "000000");
    assert.deepEqual(calls, [
      { email: "alex@university.edu", password: "Password123" },
    ]);
  });

  it("surfaces invalid code, duplicate account, and sign-in failure clearly", async () => {
    const wrongCodeFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          error: {
            code: "INVALID_REGISTRATION_CODE",
            message: "Invalid registration code.",
          },
        }),
        { status: 403, headers: { "Content-Type": "application/json" } },
      );

    const { client: c1, calls: calls1 } = makeMockClient();
    const wrongRes = await registerWithPreviewCode(
      {
        fullName: "Alex Rivera",
        email: "alex@university.edu",
        password: "Password123",
        confirmPassword: "Password123",
        registrationCode: "111111",
      },
      { client: c1, fetchImpl: wrongCodeFetch, publicEnv },
    );
    assert.equal(wrongRes.ok, false);
    assert.ok(wrongRes.fieldErrors?.registrationCode);
    assert.equal(calls1.length, 0);

    const dupFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          error: {
            code: "ACCOUNT_EXISTS",
            message: "An account with this email address already exists.",
          },
        }),
        { status: 409, headers: { "Content-Type": "application/json" } },
      );

    const { client: c2, calls: calls2 } = makeMockClient();
    const dupRes = await registerWithPreviewCode(
      {
        fullName: "Alex Rivera",
        email: "alex@university.edu",
        password: "Password123",
        confirmPassword: "Password123",
        registrationCode: "000000",
      },
      { client: c2, fetchImpl: dupFetch, publicEnv },
    );
    assert.equal(dupRes.ok, false);
    assert.equal(dupRes.accountExists, true);
    assert.equal(calls2.length, 0);

    const okFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          ok: true,
          user: { id: "u1", email: "alex@university.edu" },
          previewShortcut: true,
        }),
        { status: 201, headers: { "Content-Type": "application/json" } },
      );

    const { client: c3 } = makeMockClient({ message: "Network error" });
    const signInFailRes = await registerWithPreviewCode(
      {
        fullName: "Alex Rivera",
        email: "alex@university.edu",
        password: "Password123",
        confirmPassword: "Password123",
        registrationCode: "000000",
      },
      { client: c3, fetchImpl: okFetch, publicEnv },
    );
    assert.equal(signInFailRes.ok, false);
    assert.equal(signInFailRes.accountCreated, true);
  });

  it("distinguishes network/CORS, 404, 429, 502, and non-JSON responses", async () => {
    const baseInput = {
      fullName: "Alex Rivera",
      email: "alex@university.edu",
      password: "Password123",
      confirmPassword: "Password123",
      registrationCode: "000000",
    };
    const { client } = makeMockClient();

    const networkRes = await registerWithPreviewCode(baseInput, {
      client,
      publicEnv,
      fetchImpl: () => Promise.reject(new TypeError("Failed to fetch")),
    });
    assert.equal(networkRes.ok, false);
    assert.match(networkRes.message ?? "", /origin\/CORS/i);

    const notFoundRes = await registerWithPreviewCode(baseInput, {
      client,
      publicEnv,
      fetchImpl: () =>
        Promise.resolve(
          new Response("Not Found", {
            status: 404,
            headers: { "Content-Type": "text/plain" },
          }),
        ),
    });
    assert.equal(notFoundRes.ok, false);
    assert.match(notFoundRes.message ?? "", /endpoint could not be found/i);

    const rateLimitRes = await registerWithPreviewCode(baseInput, {
      client,
      publicEnv,
      fetchImpl: () =>
        Promise.resolve(
          new Response("", {
            status: 429,
            headers: { "Content-Type": "text/plain" },
          }),
        ),
    });
    assert.equal(rateLimitRes.ok, false);
    assert.match(rateLimitRes.message ?? "", /Too many registration attempts/i);

    const serverErrRes = await registerWithPreviewCode(baseInput, {
      client,
      publicEnv,
      fetchImpl: () =>
        Promise.resolve(
          new Response("<html>502 Bad Gateway</html>", {
            status: 502,
            headers: { "Content-Type": "text/html" },
          }),
        ),
    });
    assert.equal(serverErrRes.ok, false);
    assert.match(serverErrRes.message ?? "", /temporary error/i);

    const nonJsonOkRes = await registerWithPreviewCode(baseInput, {
      client,
      publicEnv,
      fetchImpl: () =>
        Promise.resolve(
          new Response("<html>unexpected</html>", {
            status: 200,
            headers: { "Content-Type": "text/html" },
          }),
        ),
    });
    assert.equal(nonJsonOkRes.ok, false);
    assert.match(nonJsonOkRes.message ?? "", /unexpected response/i);
  });
});
