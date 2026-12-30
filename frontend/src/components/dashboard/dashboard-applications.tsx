"use client";

import {
  AlertCircle,
  ArrowRight,
  CheckSquare,
  FileSearch,
  FolderLock,
  FolderPlus,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import * as React from "react";
import { FormStatusBanner } from "@/components/auth/form-feedback";
import { ApplicationStatusBadge } from "@/components/workspace/status-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { createClient } from "@/lib/supabase/client";
import type {
  ApplicationSummary,
  ApplicationTypeSummary,
} from "@/lib/workspace/server-queries";

const onboardingSteps = [
  {
    step: "01",
    icon: CheckSquare,
    title: "Select or confirm requirements",
    description:
      "Choose an application type or parse guideline text into proposed rules you explicitly confirm.",
  },
  {
    step: "02",
    icon: FolderLock,
    title: "Upload documents privately",
    description:
      "PDFs and scans upload directly to owner-scoped private storage locked to your verified account.",
  },
  {
    step: "03",
    icon: FileSearch,
    title: "Run readiness verification",
    description:
      "Review your deterministic readiness score, cross-document mismatches, and Smart Fix recommendations.",
  },
];

interface DashboardApplicationsProps {
  initialApplications: ApplicationSummary[];
  applicationTypes: ApplicationTypeSummary[];
  initialLoadError: string | null;
}

export function DashboardApplications({
  initialApplications,
  applicationTypes,
  initialLoadError,
}: DashboardApplicationsProps) {
  const router = useRouter();
  const [applications, setApplications] =
    React.useState<ApplicationSummary[]>(initialApplications);
  const [title, setTitle] = React.useState("");
  const [selectedTypeId, setSelectedTypeId] = React.useState(
    applicationTypes[0]?.id ?? "",
  );
  const [creating, setCreating] = React.useState(false);
  const [createError, setCreateError] = React.useState<string | undefined>();

  async function handleCreateApplication(
    event: React.FormEvent<HTMLFormElement>,
  ) {
    event.preventDefault();
    setCreateError(undefined);

    const trimmedTitle = title.trim();
    if (trimmedTitle.length < 2 || trimmedTitle.length > 200) {
      setCreateError(
        "Enter an application title between 2 and 200 characters.",
      );
      return;
    }

    if (!selectedTypeId) {
      setCreateError("Select an application type before creating.");
      return;
    }

    setCreating(true);
    try {
      const supabase = createClient();
      const { data, error } = await supabase
        .from("applications")
        .insert({
          title: trimmedTitle,
          application_type_id: selectedTypeId,
          status: "draft",
        })
        .select("id, application_type_id, title, status, created_at, updated_at")
        .single();

      if (error || !data) {
        setCreateError(
          "Unable to create application. Confirm your session is active and try again.",
        );
        return;
      }

      const typeName =
        applicationTypes.find((t) => t.id === selectedTypeId)?.name ?? null;
      const created: ApplicationSummary = {
        ...(data as Omit<ApplicationSummary, "application_type_name">),
        application_type_name: typeName,
      };

      setApplications((prev) => [created, ...prev]);
      setTitle("");
      router.push(`/dashboard/applications/${created.id}`);
      router.refresh();
    } catch {
      setCreateError(
        "A network error occurred while creating your application.",
      );
    } finally {
      setCreating(false);
    }
  }

  return (
    <div className="space-y-8">
      {initialLoadError ? (
        <FormStatusBanner variant="error" message={initialLoadError} />
      ) : null}

      <Card className="border border-border/80 bg-card/90 backdrop-blur-md">
        <CardHeader className="space-y-1.5">
          <div className="flex items-center gap-2">
            <FolderPlus className="size-4 text-primary" aria-hidden="true" />
            <CardTitle className="text-base">
              Start a new application check
            </CardTitle>
          </div>
          <CardDescription>
            Create a private workspace to upload documents, confirm checklist
            rules, and run readiness verification.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {applicationTypes.length === 0 ? (
            <div className="flex items-start gap-3 rounded-lg border border-amber-500/35 bg-amber-500/10 px-4 py-3 text-sm text-amber-200">
              <AlertCircle
                className="mt-0.5 size-4 shrink-0"
                aria-hidden="true"
              />
              <div className="space-y-1">
                <p className="font-medium">
                  No active application types are seeded yet.
                </p>
                <p className="text-xs text-amber-200/85">
                  Because application creation references `public.application_types`
                  (system-managed read-only catalog), at least one active
                  application type must be seeded in Supabase before creating new
                  applications.
                </p>
              </div>
            </div>
          ) : (
            <form
              onSubmit={handleCreateApplication}
              className="grid gap-4 sm:grid-cols-[1fr_240px_auto] sm:items-end"
            >
              <div className="space-y-1.5">
                <Label htmlFor="new-app-title">Application title</Label>
                <Input
                  id="new-app-title"
                  placeholder="e.g. Fall 2027 Graduate Fellowship"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  disabled={creating}
                  className="h-10 bg-background/60"
                  required
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="new-app-type">Application type</Label>
                <select
                  id="new-app-type"
                  value={selectedTypeId}
                  onChange={(e) => setSelectedTypeId(e.target.value)}
                  disabled={creating}
                  className="h-10 w-full rounded-lg border border-input bg-background/60 px-3 text-sm text-foreground outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
                >
                  {applicationTypes.map((type) => (
                    <option
                      key={type.id}
                      value={type.id}
                      className="bg-slate-900 text-slate-100"
                    >
                      {type.name}
                    </option>
                  ))}
                </select>
              </div>

              <Button
                type="submit"
                disabled={creating}
                className="h-10 gap-1.5"
              >
                {creating ? "Creating..." : "Create workspace"}
                <ArrowRight className="size-4" aria-hidden="true" />
              </Button>
            </form>
          )}

          {createError ? (
            <div className="mt-3">
              <FormStatusBanner variant="error" message={createError} />
            </div>
          ) : null}
        </CardContent>
      </Card>

      {applications.length === 0 ? (
        <Card className="border border-border/80 bg-card/90 backdrop-blur-md">
          <CardHeader className="space-y-2">
            <Badge variant="outline" className="w-fit">
              No applications started yet
            </Badge>
            <CardTitle className="text-lg">
              How your application readiness check works
            </CardTitle>
            <CardDescription className="max-w-2xl">
              SUBMITSAFE helps students verify every required document before
              submitting an application—catching missing files, expired IDs, and
              name or date mismatches early.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="grid gap-4 md:grid-cols-3">
              {onboardingSteps.map((item) => {
                const Icon = item.icon;
                return (
                  <div
                    key={item.step}
                    className="space-y-2.5 rounded-xl border border-border/70 bg-background/45 p-4"
                  >
                    <div className="flex items-center justify-between">
                      <span className="flex size-8 items-center justify-center rounded-lg border border-primary/25 bg-primary/10 text-primary">
                        <Icon className="size-4" aria-hidden="true" />
                      </span>
                      <span className="font-mono text-xs text-muted-foreground">
                        Step {item.step}
                      </span>
                    </div>
                    <h2 className="text-sm font-medium text-foreground">
                      {item.title}
                    </h2>
                    <p className="text-xs leading-relaxed text-muted-foreground">
                      {item.description}
                    </p>
                  </div>
                );
              })}
            </div>
          </CardContent>
        </Card>
      ) : (
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold tracking-tight">
              Your Applications ({applications.length})
            </h2>
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            {applications.map((app) => (
              <Card
                key={app.id}
                className="border border-border/80 bg-card/90 transition-colors hover:border-primary/40"
              >
                <CardHeader className="space-y-2 pb-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="space-y-1">
                      <CardTitle className="text-base">{app.title}</CardTitle>
                      <CardDescription className="text-xs">
                        {app.application_type_name ?? "Application"}
                      </CardDescription>
                    </div>
                    <ApplicationStatusBadge status={app.status} />
                  </div>
                </CardHeader>
                <CardContent className="flex items-center justify-between gap-3 pt-0">
                  <span className="text-xs text-muted-foreground">
                    Updated{" "}
                    {new Date(app.updated_at).toLocaleDateString("en-US", {
                      month: "short",
                      day: "numeric",
                      year: "numeric",
                    })}
                  </span>
                  <Button
                    nativeButton={false}
                    render={
                      <Link href={`/dashboard/applications/${app.id}`} />
                    }
                    size="sm"
                    variant="secondary"
                    className="gap-1.5"
                  >
                    Open workspace
                    <ArrowRight className="size-3.5" aria-hidden="true" />
                  </Button>
                </CardContent>
              </Card>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
