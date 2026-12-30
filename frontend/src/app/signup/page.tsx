import type { Metadata } from "next";
import { AuthShell } from "@/components/auth/auth-shell";
import { SignupForm } from "@/components/auth/signup-form";

export const metadata: Metadata = {
  title: "Create Account — SUBMITSAFE",
  description:
    "Create your SUBMITSAFE account to verify application document readiness.",
};

export default function SignupPage() {
  return (
    <AuthShell
      title="Create your SUBMITSAFE account"
      description="Start organizing and verifying your application documents with confidence."
      badge="Email confirmation required"
      footer="Your documents remain private in encrypted storage accessible only to your account."
    >
      <SignupForm />
    </AuthShell>
  );
}
