"use client";

import { ArrowLeft, AlertTriangle, ShieldCheck } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import * as React from "react";
import { SignOutButton } from "@/components/dashboard/sign-out-button";
import { AnalysisPanel } from "@/components/workspace/analysis-panel";
import { DocumentsPanel } from "@/components/workspace/documents-panel";
import { RequirementsPanel } from "@/components/workspace/requirements-panel";
import { SmartFixCenter } from "@/components/workspace/smart-fix-center";
import { ApplicationStatusBadge } from "@/components/workspace/status-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { WorkspaceBootstrapData } from "@/lib/workspace/server-queries";

type WorkspaceTab = "documents" | "requirements" | "analysis" | "fixes";

export function ApplicationWorkspace({
  data,
}: {
  data: WorkspaceBootstrapData;
}) {
  const router = useRouter();
  const [activeTab, setActiveTab] = React.useState<WorkspaceTab>("documents");

  const confirmedCount =
    data.applicationRequirements.filter((r) => r.status === "confirmed")
      .length + data.systemTemplates.length;
  const proposedCount = data.applicationRequirements.filter(
    (r) => r.status === "proposed",
  ).length;
  const activeRun =
    data.verificationRuns.find((r) => !r.is_stale) ??
    data.verificationRuns[0] ??
    null;

  function refreshWorkspace() {
    router.refresh();
  }

  const tabs: Array<{ id: WorkspaceTab; label: string; count?: number }> = [
    { id: "documents", label: "Documents", count: data.documents.length },
    {
      id: "requirements",
      label: "Requirements",
      count: confirmedCount + proposedCount,
    },
    { id: "analysis", label: "Readiness Analysis" },
    { id: "fixes", label: "Smart Fix Center", count: data.latestFindings.length },
  ];

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-6 px-6 py-8">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-border/80 pb-5">
        <div className="flex items-center gap-3">
          <Button
            nativeButton={false}
            render={<Link href="/dashboard" />}
            variant="outline"
            size="sm"
            className="gap-1.5"
          >
            <ArrowLeft className="size-3.5" aria-hidden="true" />
            Dashboard
          </Button>
          <div className="flex items-center gap-2">
            <span className="flex size-8 items-center justify-center rounded-lg border border-primary/30 bg-primary/15 text-primary">
              <ShieldCheck className="size-4" aria-hidden="true" />
            </span>
            <span className="text-sm font-semibold tracking-tight">
              SUBMITSAFE
            </span>
          </div>
        </div>

        <SignOutButton />
      </header>

      <section className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-semibold tracking-tight">
              {data.application.title}
            </h1>
            <ApplicationStatusBadge status={data.application.status} />
          </div>
          <p className="text-xs text-muted-foreground">
            {data.application.application_type_name ?? "Application"} ·{" "}
            {data.documents.length} document(s) · {confirmedCount} confirmed
            requirement(s)
            {activeRun?.readiness_score !== null &&
            activeRun?.readiness_score !== undefined
              ? ` · Latest score ${activeRun.readiness_score}/100`
              : ""}
          </p>
        </div>
      </section>

      {data.migration0004Pending ? (
        <div
          role="status"
          className="flex items-start gap-3 rounded-xl border border-amber-500/35 bg-amber-500/10 px-4 py-3 text-sm text-amber-200"
        >
          <AlertTriangle
            className="mt-0.5 size-4 shrink-0"
            aria-hidden="true"
          />
          <div className="space-y-1">
            <p className="font-medium">
              Database migration <code>202612290004</code> is pending remote
              application
            </p>
            <p className="text-xs text-amber-200/85">
              Direct private document uploads work now, while proposed
              requirement persistence and persisted readiness score breakdowns
              require applying{" "}
              <code>202612290004_application_requirements_and_scores.sql</code>{" "}
              and deploying the Milestone 2 Edge Functions.
            </p>
          </div>
        </div>
      ) : null}

      <nav
        aria-label="Workspace sections"
        className="flex flex-wrap gap-2 border-b border-border/80 pb-3"
      >
        {tabs.map((tab) => {
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              aria-current={isActive ? "page" : undefined}
              className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                isActive
                  ? "bg-primary text-primary-foreground"
                  : "bg-secondary/60 text-muted-foreground hover:bg-secondary hover:text-foreground"
              }`}
            >
              <span>{tab.label}</span>
              {tab.count !== undefined ? (
                <Badge
                  variant={isActive ? "secondary" : "outline"}
                  className="h-5 px-1.5 text-[11px]"
                >
                  {tab.count}
                </Badge>
              ) : null}
            </button>
          );
        })}
      </nav>

      {activeTab === "documents" ? (
        <DocumentsPanel
          applicationId={data.application.id}
          documents={data.documents}
          onRefresh={refreshWorkspace}
          onApplicationStatusChanged={refreshWorkspace}
        />
      ) : null}

      {activeTab === "requirements" ? (
        <RequirementsPanel
          applicationId={data.application.id}
          systemTemplates={data.systemTemplates}
          applicationRequirements={data.applicationRequirements}
          documents={data.documents}
          migration0004Pending={data.migration0004Pending}
          onRefresh={refreshWorkspace}
        />
      ) : null}

      {activeTab === "analysis" ? (
        <AnalysisPanel
          applicationId={data.application.id}
          runs={data.verificationRuns}
          findings={data.latestFindings}
          hasConfirmedRequirements={confirmedCount > 0}
          onAnalysisComplete={refreshWorkspace}
        />
      ) : null}

      {activeTab === "fixes" ? (
        <SmartFixCenter
          applicationId={data.application.id}
          findings={data.latestFindings}
          hasConfirmedRequirements={confirmedCount > 0}
          onRefresh={refreshWorkspace}
        />
      ) : null}
    </div>
  );
}
