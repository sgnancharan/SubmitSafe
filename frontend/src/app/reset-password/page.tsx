import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { AuthPorcelainShell } from "@/components/marketing/auth-porcelain-shell";
import { FormStatusBanner } from "@/components/auth/form-feedback";
import { ResetPasswordForm } from "@/components/auth/reset-password-form";
import { Button } from "@/components/ui/button";
import { getVerifiedUser } from "@/lib/supabase/server";

export const metadata: Metadata = {
  title: "Set New Password — SUBMITSAFE",
  description: "Choose a new password for your SUBMITSAFE account.",
};

async function ResetPasswordGate() {
  const user = await getVerifiedUser();

  if (!user) {
    return (
      <div className="space-y-4">
        <FormStatusBanner
          variant="error"
          message="Your password recovery session is missing or has expired. Request a fresh password reset link to continue."
        />
        <Button
          nativeButton={false}
          render={<Link href="/forgot-password" />}
          className="h-10 w-full"
        >
          Request new reset link
        </Button>
        <p className="text-center text-xs text-muted-foreground">
          <Link
            href="/login"
            className="font-medium text-muted-foreground hover:text-foreground hover:underline"
          >
            Back to sign in
          </Link>
        </p>
      </div>
    );
  }

  return <ResetPasswordForm />;
}

export default function ResetPasswordPage() {
  return (
    <AuthPorcelainShell
      title="Choose a new password"
      description="Enter a strong new password with at least 8 characters, including letters and numbers."
      badge="Verified recovery"
    >
      <Suspense
        fallback={
          <div className="py-6 text-center text-sm text-muted-foreground">
            Verifying recovery session...
          </div>
        }
      >
        <ResetPasswordGate />
      </Suspense>
    </AuthPorcelainShell>
  );
}
