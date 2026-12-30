import type { Metadata } from "next";
import { AuthPorcelainShell } from "@/components/marketing/auth-porcelain-shell";
import { SignupForm } from "@/components/auth/signup-form";

export const metadata: Metadata = {
  title: "Create Account — SUBMITSAFE",
  description:
    "Create your SUBMITSAFE account to verify application document readiness.",
};

export default function SignupPage() {
  return (
    <AuthPorcelainShell
      title="Create your SUBMITSAFE account"
      description="Start organizing and verifying your application documents with confidence."
      badge="Temporary registration"
      footer="Password requires at least 8 characters with letters and numbers. Temporary registration code is a demo shortcut and does not verify email ownership."
    >
      <SignupForm />
    </AuthPorcelainShell>
  );
}
