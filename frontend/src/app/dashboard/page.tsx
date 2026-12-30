import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { DashboardApplications } from "@/components/dashboard/dashboard-applications";
import { createClient, getVerifiedUser } from "@/lib/supabase/server";
import { loadDashboardData } from "@/lib/workspace/server-queries";

export const metadata: Metadata = {
  title: "Dashboard — SUBMITSAFE",
  description: "Your private SUBMITSAFE application readiness dashboard.",
};

async function DashboardContent() {
  // Opt authenticated request-time checks out of Cache Components prerendering.
  await connection();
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
    <DashboardApplications
      key={user.id}
      userId={user.id}
      initialApplications={dashboardData.applications}
      applicationTypes={dashboardData.applicationTypes}
      starterTemplates={dashboardData.starterTemplates}
      migration0004Pending={dashboardData.migration0004Pending}
      initialLoadError={dashboardData.loadError}
      displayName={displayName}
      userEmail={user.email ?? null}
    />
  );
}

function DashboardLoadingFallback() {
  return (
    <div
      role="status"
      aria-label="Loading dashboard"
      className="mx-auto flex w-full max-w-[1100px] flex-1 flex-col gap-6 px-4 py-10 sm:px-6 lg:px-8"
    >
      <div className="space-y-2 border-b border-rule pb-6">
        <div className="ss-skeleton h-5 w-28 rounded" />
        <div className="ss-skeleton h-9 w-64 rounded" />
        <div className="ss-skeleton h-4 w-96 max-w-full rounded" />
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <div className="ss-skeleton h-36 rounded-xl" />
        <div className="ss-skeleton h-36 rounded-xl" />
      </div>
    </div>
  );
}

export default function DashboardPage() {
  return (
    <Suspense fallback={<DashboardLoadingFallback />}>
      <DashboardContent />
    </Suspense>
  );
}
