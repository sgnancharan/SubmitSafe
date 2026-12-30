import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildAuthCallbackUrl,
  computeCooldownRemainingSeconds,
  normalizeEmailOtpToken,
  parseCooldownSecondsFromError,
  resolveVerifyOtpType,
  validateLoginInput,
  validatePasswordResetInput,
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
