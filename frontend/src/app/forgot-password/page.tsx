import type { Metadata } from "next";
import { AuthShell } from "@/components/auth/auth-shell";
import { ForgotPasswordForm } from "@/components/auth/forgot-password-form";

export const metadata: Metadata = {
  title: "Forgot Password — SUBMITSAFE",
  description: "Request a password recovery link for your SUBMITSAFE account.",
};

export default function ForgotPasswordPage() {
  return (
    <AuthShell
      title="Reset your password"
      description="Enter the email address associated with your account and we’ll send a recovery link."
      badge="Password recovery"
    >
      <ForgotPasswordForm />
    </AuthShell>
  );
}
