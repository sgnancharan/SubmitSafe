import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  handleAuthCallback,
  resolveRedirectOrigin,
  sanitizeNextPath,
  type AuthCallbackClient,
} from "./handler";

describe("sanitizeNextPath", () => {
  it("allows safe relative paths and rejects open redirects", () => {
    assert.equal(sanitizeNextPath(null), "/");
    assert.equal(sanitizeNextPath(null, "/dashboard"), "/dashboard");
    assert.equal(
      sanitizeNextPath("/dashboard?tab=docs"),
      "/dashboard?tab=docs",
    );
    assert.equal(sanitizeNextPath("https://evil.example"), "/");
    assert.equal(sanitizeNextPath("//evil.example/steal"), "/");
    assert.equal(sanitizeNextPath("/\\evil.example"), "/");
    assert.equal(sanitizeNextPath("javascript:alert(1)"), "/");
  });
});

describe("resolveRedirectOrigin", () => {
  it("ignores x-forwarded-host in development and validates it in production", () => {
    const reqUrl = new URL("http://localhost:3000/auth/callback");
    const headers = new Headers({
      "x-forwarded-host": "app.submitsafe.example",
      "x-forwarded-proto": "https",
    });

    assert.equal(
      resolveRedirectOrigin(reqUrl, headers, true),
      "http://localhost:3000",
    );
    assert.equal(
      resolveRedirectOrigin(reqUrl, headers, false),
      "https://app.submitsafe.example",
    );

    const maliciousHeaders = new Headers({
      "x-forwarded-host": "evil.example/phish",
    });
    assert.equal(
      resolveRedirectOrigin(reqUrl, maliciousHeaders, false),
      "http://localhost:3000",
    );
  });
});

describe("handleAuthCallback", () => {
  it("exchanges PKCE code and defaults redirect to /dashboard with no-store", async () => {
    let exchangedCode: string | null = null;
    const mockClient: AuthCallbackClient = {
      auth: {
        exchangeCodeForSession: async (code) => {
          exchangedCode = code;
          return { error: null };
        },
        verifyOtp: async () => ({ error: null }),
      },
    };

    const req = new Request(
      "http://localhost:3000/auth/callback?code=pkce_test_code",
    );
    const res = await handleAuthCallback(req, async () => mockClient, true);

    assert.equal(exchangedCode, "pkce_test_code");
    assert.equal(res.status, 307);
    assert.equal(
      res.headers.get("Location"),
      "http://localhost:3000/dashboard",
    );
    assert.equal(res.headers.get("Cache-Control"), "no-store");
  });

  it("redirects to /login with safe error code without leaking code or raw errors", async () => {
    const mockClient: AuthCallbackClient = {
      auth: {
        exchangeCodeForSession: async () => ({
          error: new Error("sensitive_internal_token_detail"),
        }),
        verifyOtp: async () => ({ error: null }),
      },
    };

    const req = new Request(
      "http://localhost:3000/auth/callback?code=bad_secret_code&next=//evil.example",
    );
    const res = await handleAuthCallback(req, async () => mockClient, true);
    const location = res.headers.get("Location") ?? "";

    assert.equal(res.status, 307);
    assert.equal(
      location,
      "http://localhost:3000/login?auth_error=auth_callback_failed",
    );
    assert.equal(location.includes("bad_secret_code"), false);
    assert.equal(location.includes("sensitive_internal_token_detail"), false);
    assert.equal(location.includes("evil.example"), false);
  });

  it("verifies token_hash for supported OTP types and handles recovery next path", async () => {
    let verifiedType: string | null = null;
    let verifiedHash: string | null = null;
    const mockClient: AuthCallbackClient = {
      auth: {
        exchangeCodeForSession: async () => ({ error: null }),
        verifyOtp: async ({ type, token_hash }) => {
          verifiedType = type;
          verifiedHash = token_hash;
          return { error: null };
        },
      },
    };

    const otpReq = new Request(
      "http://localhost:3000/auth/callback?token_hash=hash123&type=recovery&next=/reset-password",
    );
    const otpRes = await handleAuthCallback(otpReq, async () => mockClient, true);
    assert.equal(verifiedType, "recovery");
    assert.equal(verifiedHash, "hash123");
    assert.equal(
      otpRes.headers.get("Location"),
      "http://localhost:3000/reset-password",
    );

    const emptyReq = new Request("http://localhost:3000/auth/callback");
    const emptyRes = await handleAuthCallback(
      emptyReq,
      async () => mockClient,
      true,
    );
    assert.equal(
      emptyRes.headers.get("Location"),
      "http://localhost:3000/login?auth_error=auth_callback_failed",
    );
  });
});
