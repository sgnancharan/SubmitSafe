"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import * as React from "react";
import { FormStatusBanner, FieldError } from "@/components/auth/form-feedback";
import { PasswordInput } from "@/components/auth/password-input";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { signUpWithPassword } from "@/lib/supabase/auth";
import { validateSignupInput } from "@/lib/supabase/auth-helpers";

const PENDING_EMAIL_KEY = "submitsafe.pending_verification_email";
const PENDING_SENT_AT_KEY = "submitsafe.pending_verification_sent_at";

export function SignupForm() {
  const router = useRouter();
  const [fullName, setFullName] = React.useState("");
  const [email, setEmail] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [confirmPassword, setConfirmPassword] = React.useState("");
  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string>>(
    {},
  );
  const [formError, setFormError] = React.useState<string | undefined>();
  const [submitting, setSubmitting] = React.useState(false);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(undefined);

    const errors = validateSignupInput({
      fullName,
      email,
      password,
      confirmPassword,
    });

    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      return;
    }

    setFieldErrors({});
    setSubmitting(true);

    try {
      const normalizedEmail = email.trim();
      const result = await signUpWithPassword({
        fullName: fullName.trim(),
        email: normalizedEmail,
        password,
        redirectOrigin: window.location.origin,
      });

      if (!result.ok) {
        setFormError(
          result.message ??
            "Unable to create your account right now. Please try again.",
        );
        return;
      }

      if (!result.requiresEmailConfirmation) {
        router.replace("/dashboard");
        router.refresh();
        return;
      }

      try {
        window.sessionStorage.setItem(PENDING_EMAIL_KEY, normalizedEmail);
        window.sessionStorage.setItem(
          PENDING_SENT_AT_KEY,
          String(Date.now()),
        );
      } catch {
        // Ignore sessionStorage restrictions in private browsing contexts.
      }

      router.push("/verify-email?sent=1");
    } catch {
      setFormError(
        "A network error occurred while creating your account. Please try again.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} noValidate className="space-y-4">
      <FormStatusBanner variant="error" message={formError} />

      <div className="space-y-1.5">
        <Label htmlFor="signup-full-name">Full name</Label>
        <Input
          id="signup-full-name"
          name="fullName"
          type="text"
          autoComplete="name"
          placeholder="Alex Rivera"
          value={fullName}
          onChange={(e) => setFullName(e.target.value)}
          aria-invalid={Boolean(fieldErrors.fullName)}
          aria-describedby={
            fieldErrors.fullName ? "signup-full-name-error" : undefined
          }
          disabled={submitting}
          className="h-10 bg-background/60"
          required
        />
        <FieldError
          id="signup-full-name-error"
          message={fieldErrors.fullName}
        />
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="signup-email">Email address</Label>
        <Input
          id="signup-email"
          name="email"
          type="email"
          autoComplete="email"
          placeholder="you@university.edu"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          aria-invalid={Boolean(fieldErrors.email)}
          aria-describedby={fieldErrors.email ? "signup-email-error" : undefined}
          disabled={submitting}
          className="h-10 bg-background/60"
          required
        />
        <FieldError id="signup-email-error" message={fieldErrors.email} />
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="signup-password">Password</Label>
        <PasswordInput
          id="signup-password"
          name="password"
          autoComplete="new-password"
          placeholder="At least 8 characters with letters & numbers"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          aria-invalid={Boolean(fieldErrors.password)}
          aria-describedby={
            fieldErrors.password ? "signup-password-error" : undefined
          }
          disabled={submitting}
          required
        />
        <FieldError id="signup-password-error" message={fieldErrors.password} />
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="signup-confirm-password">Confirm password</Label>
        <PasswordInput
          id="signup-confirm-password"
          name="confirmPassword"
          autoComplete="new-password"
          placeholder="Re-enter your password"
          value={confirmPassword}
          onChange={(e) => setConfirmPassword(e.target.value)}
          aria-invalid={Boolean(fieldErrors.confirmPassword)}
          aria-describedby={
            fieldErrors.confirmPassword
              ? "signup-confirm-password-error"
              : undefined
          }
          disabled={submitting}
          required
        />
        <FieldError
          id="signup-confirm-password-error"
          message={fieldErrors.confirmPassword}
        />
      </div>

      <Button
        type="submit"
        className="h-10 w-full font-medium"
        disabled={submitting}
      >
        {submitting ? "Creating account..." : "Create account"}
      </Button>

      <p className="text-center text-xs text-muted-foreground">
        Already have an account?{" "}
        <Link
          href="/login"
          className="font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-sm"
        >
          Sign in
        </Link>
      </p>
    </form>
  );
}
