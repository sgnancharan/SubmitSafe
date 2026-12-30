"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import * as React from "react";
import { DemoCodeDialog } from "@/components/auth/demo-code-dialog";
import { FieldError, FormStatusBanner } from "@/components/auth/form-feedback";
import { PasswordInput } from "@/components/auth/password-input";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { registerWithPreviewCode } from "@/lib/supabase/auth";
import {
  PREVIEW_REGISTRATION_CODE_LENGTH,
  validatePreviewRegistrationInput,
} from "@/lib/supabase/auth-helpers";

export function SignupForm() {
  const router = useRouter();
  const [fullName, setFullName] = React.useState("");
  const [email, setEmail] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [confirmPassword, setConfirmPassword] = React.useState("");
  const [registrationCode, setRegistrationCode] = React.useState("");
  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string>>(
    {},
  );
  const [formError, setFormError] = React.useState<string | undefined>();
  const [showSignInLink, setShowSignInLink] = React.useState(false);
  const [submitting, setSubmitting] = React.useState(false);
  const [demoCodeOpen, setDemoCodeOpen] = React.useState(false);
  const demoCodeTriggerRef = React.useRef<HTMLButtonElement | null>(null);
  const closeDemoCodeDialog = React.useCallback(() => {
    setDemoCodeOpen(false);
  }, []);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(undefined);
    setShowSignInLink(false);

    const errors = validatePreviewRegistrationInput({
      fullName,
      email,
      password,
      confirmPassword,
      registrationCode,
    });

    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      return;
    }

    setFieldErrors({});
    setSubmitting(true);

    try {
      const result = await registerWithPreviewCode({
        fullName: fullName.trim(),
        email: email.trim(),
        password,
        confirmPassword,
        registrationCode: registrationCode.trim(),
      });

      if (!result.ok) {
        if (result.fieldErrors) {
          setFieldErrors(result.fieldErrors);
        }
        setFormError(
          result.message ??
            "Unable to create your account right now. Please try again.",
        );
        setShowSignInLink(
          Boolean(result.accountExists || result.accountCreated),
        );
        return;
      }

      router.replace("/dashboard");
      router.refresh();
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
      <div
        role="note"
        className="rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-900 dark:text-amber-200"
      >
        <p className="font-semibold">Temporary demo access</p>
        <p className="mt-1">
          Enter <strong className="font-semibold">000000</strong> as your
          registration code to create a demo account.
        </p>
        <p className="mt-1">
          For demo purposes only. This does not verify email ownership.
        </p>
      </div>

      <FormStatusBanner variant="error" message={formError} />

      {showSignInLink ? (
        <p className="text-center text-xs text-muted-foreground">
          <Link
            href="/login"
            className="font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-sm"
          >
            Go to sign in
          </Link>
        </p>
      ) : null}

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

      <div className="space-y-1.5">
        <Label htmlFor="signup-registration-code">
          Registration code (6 digits)
        </Label>
        <div className="flex items-center gap-2">
          <Input
            id="signup-registration-code"
            name="registrationCode"
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={PREVIEW_REGISTRATION_CODE_LENGTH}
            placeholder="Enter 6-digit preview code"
            value={registrationCode}
            onChange={(e) =>
              setRegistrationCode(
                e.target.value
                  .replace(/\D/g, "")
                  .slice(0, PREVIEW_REGISTRATION_CODE_LENGTH),
              )
            }
            aria-invalid={Boolean(fieldErrors.registrationCode)}
            aria-describedby={
              fieldErrors.registrationCode
                ? "signup-registration-code-error"
                : "signup-registration-code-hint"
            }
            disabled={submitting}
            className="h-10 min-w-0 flex-1 bg-background/60 font-mono tracking-[0.25em]"
            required
          />
          <Button
            ref={demoCodeTriggerRef}
            type="button"
            variant="outline"
            onClick={() => setDemoCodeOpen(true)}
            aria-haspopup="dialog"
            aria-expanded={demoCodeOpen}
            className="h-10 shrink-0 border-electric-tint bg-electric-wash px-3 text-xs font-semibold text-electric hover:bg-electric-tint/70 hover:text-electric-hover"
          >
            Demo code?
          </Button>
        </div>
        <p
          id="signup-registration-code-hint"
          className="text-[11px] text-muted-foreground"
        >
          Verified server-side before creating your account.
        </p>
        <FieldError
          id="signup-registration-code-error"
          message={fieldErrors.registrationCode}
        />
      </div>

      <DemoCodeDialog
        open={demoCodeOpen}
        onClose={closeDemoCodeDialog}
        triggerRef={demoCodeTriggerRef}
      />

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
