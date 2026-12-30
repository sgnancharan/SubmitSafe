import type { Metadata } from "next";
import { Suspense } from "react";
import { AuthPorcelainShell } from "@/components/marketing/auth-porcelain-shell";
import { VerifyEmailForm } from "@/components/auth/verify-email-form";

export const metadata: Metadata = {
  title: "Verify Email — SUBMITSAFE",
  description:
    "Enter your 8-digit verification code to confirm your SUBMITSAFE account.",
};

export default function VerifyEmailPage() {
  return (
    <AuthPorcelainShell
      title="Verify your email address"
      description="Enter the 8-digit verification code from your confirmation email, or open the confirmation link."
      badge="8-digit OTP"
      footer="Didn’t receive it? Check your spam folder or wait for the 60-second resend timer."
    >
      <Suspense
        fallback={
          <div className="py-6 text-center text-sm text-muted-foreground">
            Loading verification form...
          </div>
        }
      >
        <VerifyEmailForm />
      </Suspense>
    </AuthPorcelainShell>
  );
}
