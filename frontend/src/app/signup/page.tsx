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
      badge="Email confirmation"
      footer="Password requires at least 8 characters with letters and numbers. Documents remain in private storage where supported."
    >
      <SignupForm />
    </AuthPorcelainShell>
  );
}
