"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import * as React from "react";
import { FieldError, FormStatusBanner } from "@/components/auth/form-feedback";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { resendVerificationEmail, verifyEmailOtp } from "@/lib/supabase/auth";
import {
  EMAIL_OTP_LENGTH,
  normalizeEmailOtpToken,
  parseCooldownSecondsFromError,
  RESEND_COOLDOWN_SECONDS,
  resolveVerifyOtpType,
  validateEmail,
} from "@/lib/supabase/auth-helpers";

const PENDING_EMAIL_KEY = "submitsafe.pending_verification_email";
const PENDING_SENT_AT_KEY = "submitsafe.pending_verification_sent_at";

const noopSubscribe = () => () => {};

function readPendingEmail(): string {
  try {
    return window.sessionStorage.getItem(PENDING_EMAIL_KEY) ?? "";
  } catch {
    return "";
  }
}

function readPendingSentAt(): number | null {
  try {
    const raw = window.sessionStorage.getItem(PENDING_SENT_AT_KEY);
    if (!raw) return null;
    const parsed = Number.parseInt(raw, 10);
    return Number.isFinite(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function VerifyEmailForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const otpType = resolveVerifyOtpType(searchParams.get("type"));
  const sentOnRedirect = searchParams.get("sent") === "1";

  const storedEmail = React.useSyncExternalStore(
    noopSubscribe,
    readPendingEmail,
    () => "",
  );
  const storedSentAt = React.useSyncExternalStore(
    noopSubscribe,
    readPendingSentAt,
    () => null,
  );

  const [emailOverride, setEmailOverride] = React.useState<string | null>(null);
  const email = emailOverride ?? storedEmail;

  const [token, setToken] = React.useState("");
  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string>>(
    {},
  );
  const [statusBanner, setStatusBanner] = React.useState<{
    variant: "error" | "success" | "info";
    message: string;
  } | null>(
    sentOnRedirect
      ? {
          variant: "info",
          message:
            "If this email is eligible, an 8-digit verification code and confirmation link have been sent to your inbox.",
        }
      : null,
  );
  const [verifying, setVerifying] = React.useState(false);
  const [resending, setResending] = React.useState(false);
  const [cooldownUntilOverride, setCooldownUntilOverride] = React.useState<
    number | null
  >(null);
  const [nowMs, setNowMs] = React.useState<number | null>(null);

  const cooldownUntilMs =
    cooldownUntilOverride ??
    (storedSentAt !== null
      ? storedSentAt + RESEND_COOLDOWN_SECONDS * 1000
      : null);

  const cooldownSeconds =
    cooldownUntilMs !== null && nowMs !== null
      ? Math.max(0, Math.ceil((cooldownUntilMs - nowMs) / 1000))
      : 0;

  React.useEffect(() => {
    if (cooldownUntilMs === null) {
      return;
    }

    const tick = () => {
      setNowMs(Date.now());
    };
    const frameId = window.requestAnimationFrame(tick);
    const timerId = window.setInterval(tick, 1000);

    return () => {
      window.cancelAnimationFrame(frameId);
      window.clearInterval(timerId);
    };
  }, [cooldownUntilMs]);

  async function handleVerify(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setStatusBanner(null);

    const errors: Record<string, string> = {};
    const emailError = validateEmail(email);
    if (emailError) {
      errors.email = emailError;
    }

    const normalizedOtp = normalizeEmailOtpToken(token);
    if (!normalizedOtp) {
      errors.token = `Enter the ${EMAIL_OTP_LENGTH}-digit numeric verification code.`;
    }

    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      return;
    }

    setFieldErrors({});
    setVerifying(true);

    try {
      const result = await verifyEmailOtp({
        email: email.trim(),
        token: normalizedOtp!,
        type: otpType,
      });

      if (!result.ok) {
        setStatusBanner({
          variant: "error",
          message:
            result.message ??
            "Verification failed. Check your code or request a new one.",
        });
        return;
      }

      try {
        window.sessionStorage.removeItem(PENDING_EMAIL_KEY);
        window.sessionStorage.removeItem(PENDING_SENT_AT_KEY);
      } catch {
        // Ignore storage errors.
      }

      router.replace("/dashboard");
      router.refresh();
    } catch {
      setStatusBanner({
        variant: "error",
        message: "A network error occurred while verifying your code.",
      });
    } finally {
      setVerifying(false);
    }
  }

  async function handleResend() {
    setStatusBanner(null);

    const emailError = validateEmail(email);
    if (emailError) {
      setFieldErrors({ email: emailError });
      return;
    }

    if (cooldownSeconds > 0) {
      return;
    }

    setFieldErrors({});
    setResending(true);

    try {
      const result = await resendVerificationEmail({
        email: email.trim(),
        redirectOrigin: window.location.origin,
      });

      if (!result.ok) {
        const parsedCooldown = parseCooldownSecondsFromError(result.message);
        if (parsedCooldown) {
          const now = Date.now();
          setNowMs(now);
          setCooldownUntilOverride(now + parsedCooldown * 1000);
        }
        setStatusBanner({
          variant: "error",
          message:
            result.message ??
            "Unable to resend verification email right now. Wait a moment and try again.",
        });
        return;
      }

      const now = Date.now();
      setNowMs(now);
      setCooldownUntilOverride(now + RESEND_COOLDOWN_SECONDS * 1000);
      try {
        window.sessionStorage.setItem(PENDING_EMAIL_KEY, email.trim());
        window.sessionStorage.setItem(PENDING_SENT_AT_KEY, String(now));
      } catch {
        // Ignore storage errors.
      }

      setStatusBanner({
        variant: "success",
        message:
          "If this email is eligible, a fresh 8-digit verification code has been sent.",
      });
    } catch {
      setStatusBanner({
        variant: "error",
        message: "A network error occurred while resending the code.",
      });
    } finally {
      setResending(false);
    }
  }

  return (
    <form onSubmit={handleVerify} noValidate className="space-y-4">
      {statusBanner ? (
        <FormStatusBanner
          variant={statusBanner.variant}
          message={statusBanner.message}
        />
      ) : null}

      <div className="space-y-1.5">
        <Label htmlFor="verify-email-address">Email address</Label>
        <Input
          id="verify-email-address"
          name="email"
          type="email"
          autoComplete="email"
          placeholder="you@university.edu"
          value={email}
          onChange={(e) => setEmailOverride(e.target.value)}
          aria-invalid={Boolean(fieldErrors.email)}
          aria-describedby={
            fieldErrors.email ? "verify-email-address-error" : undefined
          }
          disabled={verifying || resending}
          className="h-10 bg-background/60"
          required
        />
        <FieldError
          id="verify-email-address-error"
          message={fieldErrors.email}
        />
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="verify-otp-code">8-digit verification code</Label>
        <Input
          id="verify-otp-code"
          name="token"
          type="text"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={EMAIL_OTP_LENGTH}
          placeholder="12345678"
          value={token}
          onChange={(e) =>
            setToken(e.target.value.replace(/\D/g, "").slice(0, EMAIL_OTP_LENGTH))
          }
          aria-invalid={Boolean(fieldErrors.token)}
          aria-describedby={
            fieldErrors.token ? "verify-otp-code-error" : "verify-otp-hint"
          }
          disabled={verifying}
          className="h-11 bg-background/60 font-mono text-center text-lg tracking-[0.35em]"
          required
        />
        <p id="verify-otp-hint" className="text-xs text-muted-foreground">
          Enter the 8-digit code from your confirmation email, or click the
          confirmation link in that email.
        </p>
        <FieldError id="verify-otp-code-error" message={fieldErrors.token} />
      </div>

      <Button
        type="submit"
        className="h-10 w-full font-medium"
        disabled={verifying || resending}
      >
        {verifying ? "Verifying code..." : "Verify and continue"}
      </Button>

      <div className="flex items-center justify-between gap-3 pt-1">
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={handleResend}
          disabled={verifying || resending || cooldownSeconds > 0}
          className="h-9"
        >
          {resending
            ? "Sending..."
            : cooldownSeconds > 0
              ? `Resend in ${cooldownSeconds}s`
              : "Resend verification code"}
        </Button>

        <Link
          href="/login"
          className="text-xs font-medium text-muted-foreground hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-sm"
        >
          Back to sign in
        </Link>
      </div>
    </form>
  );
}
