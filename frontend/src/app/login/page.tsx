import type { Metadata } from "next";
import { Suspense } from "react";
import { AuthPorcelainShell } from "@/components/marketing/auth-porcelain-shell";
import { LoginForm } from "@/components/auth/login-form";

export const metadata: Metadata = {
  title: "Sign In — SUBMITSAFE",
  description:
    "Sign in to your SUBMITSAFE workspace to review application readiness.",
};

export default function LoginPage() {
  return (
    <AuthPorcelainShell
      title="Sign in to SUBMITSAFE"
      description="Access your application checklists, private document uploads, and readiness reviews."
      badge="PKCE Session"
      footer="Protected by Supabase Auth with HTTP-only session cookies and row-level isolation."
    >
      <Suspense
        fallback={
          <div className="py-6 text-center text-sm text-muted-foreground">
            Loading sign-in form...
          </div>
        }
      >
        <LoginForm />
      </Suspense>
    </AuthPorcelainShell>
  );
}
