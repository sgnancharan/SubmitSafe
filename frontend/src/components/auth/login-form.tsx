"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import * as React from "react";
import { FieldError, FormStatusBanner } from "@/components/auth/form-feedback";
import { PasswordInput } from "@/components/auth/password-input";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { signInWithPassword } from "@/lib/supabase/auth";
import { validateLoginInput } from "@/lib/supabase/auth-helpers";
import { resolvePostSignInUrl } from "@/lib/supabase/session-isolation";

const AUTH_ERROR_MESSAGES: Record<string, string> = {
  access_denied: "Authentication was cancelled or denied.",
  otp_expired:
    "Your verification link or code has expired. Request a new one below.",
  auth_callback_failed:
    "Unable to complete verification from that link. Sign in or request a new link.",
};

export function LoginForm() {
  const searchParams = useSearchParams();
  const safeNext = resolvePostSignInUrl(searchParams.get("next"));
  const authErrorCode = searchParams.get("auth_error");
  const initialError = authErrorCode
    ? AUTH_ERROR_MESSAGES[authErrorCode] ??
      AUTH_ERROR_MESSAGES.auth_callback_failed
    : undefined;

  const [email, setEmail] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string>>(
    {},
  );
  const [formError, setFormError] = React.useState<string | undefined>(
    initialError,
  );
  const [showVerifyLink, setShowVerifyLink] = React.useState(false);
  const [submitting, setSubmitting] = React.useState(false);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(undefined);
    setShowVerifyLink(false);

    const errors = validateLoginInput({ email, password });
    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      return;
    }

    setFieldErrors({});
    setSubmitting(true);

    try {
      const result = await signInWithPassword({
        email: email.trim(),
        password,
      });

      if (!result.ok) {
        setFormError(result.message ?? "Invalid email or password.");
        if (result.emailUnconfirmed) {
          setShowVerifyLink(true);
          try {
            window.sessionStorage.setItem(
              "submitsafe.pending_verification_email",
              email.trim(),
            );
          } catch {
            // Ignore storage errors.
          }
        }
        return;
      }

      // Full-page navigation guarantees a clean client tree and cache boundary
      // for the newly authenticated account.
      window.location.assign(safeNext);
    } catch {
      setFormError("A network error occurred while signing in. Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} noValidate className="space-y-4">
      <FormStatusBanner variant="error" message={formError} />

      {showVerifyLink ? (
        <div className="text-right">
          <Link
            href="/verify-email"
            className="text-xs font-medium text-primary hover:underline"
          >
            Go to email verification →
          </Link>
        </div>
      ) : null}

      <div className="space-y-1.5">
        <Label htmlFor="login-email">Email address</Label>
        <Input
          id="login-email"
          name="email"
          type="email"
          autoComplete="email"
          placeholder="you@university.edu"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          aria-invalid={Boolean(fieldErrors.email)}
          aria-describedby={fieldErrors.email ? "login-email-error" : undefined}
          disabled={submitting}
          className="h-10 bg-background/60"
          required
        />
        <FieldError id="login-email-error" message={fieldErrors.email} />
      </div>

      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <Label htmlFor="login-password">Password</Label>
          <Link
            href="/forgot-password"
            className="text-xs font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-sm"
          >
            Forgot password?
          </Link>
        </div>
        <PasswordInput
          id="login-password"
          name="password"
          autoComplete="current-password"
          placeholder="Enter your password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          aria-invalid={Boolean(fieldErrors.password)}
          aria-describedby={
            fieldErrors.password ? "login-password-error" : undefined
          }
          disabled={submitting}
          required
        />
        <FieldError id="login-password-error" message={fieldErrors.password} />
      </div>

      <Button
        type="submit"
        className="h-10 w-full font-medium"
        disabled={submitting}
      >
        {submitting ? "Signing in..." : "Sign in"}
      </Button>

      <p className="text-center text-xs text-muted-foreground">
        Need a SUBMITSAFE account?{" "}
        <Link
          href="/signup"
          className="font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-sm"
        >
          Create account
        </Link>
      </p>
    </form>
  );
}
