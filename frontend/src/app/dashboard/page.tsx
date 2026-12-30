import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ShieldCheck } from "lucide-react";
import { Suspense } from "react";
import { DashboardApplications } from "@/components/dashboard/dashboard-applications";
import { SignOutButton } from "@/components/dashboard/sign-out-button";
import { Badge } from "@/components/ui/badge";
import { createClient, getVerifiedUser } from "@/lib/supabase/server";
import { loadDashboardData } from "@/lib/workspace/server-queries";

export const metadata: Metadata = {
  title: "Dashboard — SUBMITSAFE",
  description: "Your private SUBMITSAFE application readiness workspace.",
};

async function DashboardContent() {
  const user = await getVerifiedUser();
  if (!user) {
    redirect("/login?next=/dashboard");
  }

  const supabase = await createClient();
  const [{ data: profile }, dashboardData] = await Promise.all([
    supabase
      .from("profiles")
      .select("full_name")
      .eq("id", user.id)
      .maybeSingle(),
    loadDashboardData(user.id),
  ]);

  const metadataName =
    typeof user.user_metadata?.full_name === "string"
      ? user.user_metadata.full_name.trim()
      : "";
  const displayName =
    profile?.full_name?.trim() || metadataName || user.email || "Applicant";

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-8 px-6 py-10">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-border/80 pb-6">
        <div className="flex items-center gap-3">
          <Link
            href="/"
            className="flex size-9 items-center justify-center rounded-lg border border-primary/30 bg-primary/15 text-primary"
          >
            <ShieldCheck className="size-4" aria-hidden="true" />
          </Link>
          <div>
            <div className="flex items-center gap-2">
              <span className="text-sm font-semibold tracking-tight">
                SUBMITSAFE
              </span>
              <Badge variant="secondary">Verified Session</Badge>
            </div>
            <p className="text-xs text-muted-foreground">
              Signed in as {displayName}
              {user.email && displayName !== user.email
                ? ` (${user.email})`
                : ""}
            </p>
          </div>
        </div>

        <SignOutButton />
      </header>

      <section className="space-y-2">
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">
          Application Readiness Workspace
        </h1>
        <p className="max-w-2xl text-sm leading-relaxed text-muted-foreground">
          Manage your application checklists, private document uploads, and
          evidence-backed readiness verification.
        </p>
      </section>

      <DashboardApplications
        initialApplications={dashboardData.applications}
        applicationTypes={dashboardData.applicationTypes}
        initialLoadError={dashboardData.loadError}
      />
    </div>
  );
}

export default function DashboardPage() {
  return (
    <main className="flex flex-1 flex-col">
      <Suspense
        fallback={
          <div className="mx-auto flex w-full max-w-5xl flex-1 items-center justify-center px-6 py-16 text-sm text-muted-foreground">
            Loading your applications...
          </div>
        }
      >
        <DashboardContent />
      </Suspense>
    </main>
  );
}
