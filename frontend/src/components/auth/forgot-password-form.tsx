"use client";

import Link from "next/link";
import * as React from "react";
import { FieldError, FormStatusBanner } from "@/components/auth/form-feedback";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { requestPasswordReset } from "@/lib/supabase/auth";
import {
  parseCooldownSecondsFromError,
  RESEND_COOLDOWN_SECONDS,
  validateEmail,
} from "@/lib/supabase/auth-helpers";

export function ForgotPasswordForm() {
  const [email, setEmail] = React.useState("");
  const [fieldError, setFieldError] = React.useState<string | undefined>();
  const [statusBanner, setStatusBanner] = React.useState<{
    variant: "error" | "success";
    message: string;
  } | null>(null);
  const [submitting, setSubmitting] = React.useState(false);
  const [cooldownSeconds, setCooldownSeconds] = React.useState(0);

  React.useEffect(() => {
    if (cooldownSeconds <= 0) {
      return;
    }
    const timer = window.setInterval(() => {
      setCooldownSeconds((prev) => (prev > 1 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [cooldownSeconds]);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setStatusBanner(null);

    const emailValidation = validateEmail(email);
    if (emailValidation) {
      setFieldError(emailValidation);
      return;
    }

    if (cooldownSeconds > 0) {
      return;
    }

    setFieldError(undefined);
    setSubmitting(true);

    try {
      const result = await requestPasswordReset({
        email: email.trim(),
        redirectOrigin: window.location.origin,
        nextPath: "/reset-password",
      });

      if (!result.ok) {
        const parsed = parseCooldownSecondsFromError(result.message);
        if (parsed) {
          setCooldownSeconds(parsed);
        }
        setStatusBanner({
          variant: "error",
          message:
            result.message ??
            "Unable to process password reset right now. Please try again shortly.",
        });
        return;
      }

      setCooldownSeconds(RESEND_COOLDOWN_SECONDS);
      setStatusBanner({
        variant: "success",
        message:
          "If an account exists for that email address, a password reset link has been sent. Open the link from your email to set a new password.",
      });
    } catch {
      setStatusBanner({
        variant: "error",
        message: "A network error occurred. Please try again.",
      });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} noValidate className="space-y-4">
      {statusBanner ? (
        <FormStatusBanner
          variant={statusBanner.variant}
          message={statusBanner.message}
        />
      ) : null}

      <div className="space-y-1.5">
        <Label htmlFor="forgot-email">Email address</Label>
        <Input
          id="forgot-email"
          name="email"
          type="email"
          autoComplete="email"
          placeholder="you@university.edu"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          aria-invalid={Boolean(fieldError)}
          aria-describedby={fieldError ? "forgot-email-error" : undefined}
          disabled={submitting}
          className="h-10 bg-background/60"
          required
        />
        <FieldError id="forgot-email-error" message={fieldError} />
      </div>

      <Button
        type="submit"
        className="h-10 w-full font-medium"
        disabled={submitting || cooldownSeconds > 0}
      >
        {submitting
          ? "Sending reset link..."
          : cooldownSeconds > 0
            ? `Resend link in ${cooldownSeconds}s`
            : "Send password reset link"}
      </Button>

      <p className="text-center text-xs text-muted-foreground">
        Remembered your password?{" "}
        <Link
          href="/login"
          className="font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-sm"
        >
          Return to sign in
        </Link>
      </p>
    </form>
  );
}
