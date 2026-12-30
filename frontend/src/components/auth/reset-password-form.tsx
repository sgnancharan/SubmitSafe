"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import * as React from "react";
import { FieldError, FormStatusBanner } from "@/components/auth/form-feedback";
import { PasswordInput } from "@/components/auth/password-input";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { updatePassword } from "@/lib/supabase/auth";
import { validatePasswordResetInput } from "@/lib/supabase/auth-helpers";

export function ResetPasswordForm() {
  const router = useRouter();
  const [password, setPassword] = React.useState("");
  const [confirmPassword, setConfirmPassword] = React.useState("");
  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string>>(
    {},
  );
  const [statusBanner, setStatusBanner] = React.useState<{
    variant: "error" | "success";
    message: string;
  } | null>(null);
  const [submitting, setSubmitting] = React.useState(false);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setStatusBanner(null);

    const errors = validatePasswordResetInput({ password, confirmPassword });
    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      return;
    }

    setFieldErrors({});
    setSubmitting(true);

    try {
      const result = await updatePassword(password);
      if (!result.ok) {
        setStatusBanner({
          variant: "error",
          message:
            result.message ??
            "Unable to update your password. Request a fresh reset link.",
        });
        return;
      }

      setStatusBanner({
        variant: "success",
        message: "Password updated. Redirecting to your workspace...",
      });
      router.replace("/dashboard");
      router.refresh();
    } catch {
      setStatusBanner({
        variant: "error",
        message: "A network error occurred while updating your password.",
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
        <Label htmlFor="reset-password">New password</Label>
        <PasswordInput
          id="reset-password"
          name="password"
          autoComplete="new-password"
          placeholder="At least 8 characters with letters & numbers"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          aria-invalid={Boolean(fieldErrors.password)}
          aria-describedby={
            fieldErrors.password ? "reset-password-error" : undefined
          }
          disabled={submitting}
          required
        />
        <FieldError id="reset-password-error" message={fieldErrors.password} />
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="reset-confirm-password">Confirm new password</Label>
        <PasswordInput
          id="reset-confirm-password"
          name="confirmPassword"
          autoComplete="new-password"
          placeholder="Re-enter your new password"
          value={confirmPassword}
          onChange={(e) => setConfirmPassword(e.target.value)}
          aria-invalid={Boolean(fieldErrors.confirmPassword)}
          aria-describedby={
            fieldErrors.confirmPassword
              ? "reset-confirm-password-error"
              : undefined
          }
          disabled={submitting}
          required
        />
        <FieldError
          id="reset-confirm-password-error"
          message={fieldErrors.confirmPassword}
        />
      </div>

      <Button
        type="submit"
        className="h-10 w-full font-medium"
        disabled={submitting}
      >
        {submitting ? "Updating password..." : "Update password"}
      </Button>

      <p className="text-center text-xs text-muted-foreground">
        <Link
          href="/dashboard"
          className="font-medium text-muted-foreground hover:text-foreground hover:underline rounded-sm"
        >
          Back to dashboard
        </Link>
      </p>
    </form>
  );
}
