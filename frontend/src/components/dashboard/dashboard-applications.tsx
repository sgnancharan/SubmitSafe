"use client";

import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  CheckSquare,
  ChevronRight,
  Clock,
  FileSearch,
  FileText,
  FolderKanban,
  FolderLock,
  LayoutDashboard,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Search,
  X,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import * as React from "react";
import { cn } from "cn";
import { CreateApplicationFlow } from "@/components/dashboard/create-application-flow";
import { SignOutButton } from "@/components/dashboard/sign-out-button";
import { ResearchWorkspacePanel } from "@/components/research/research-workspace-panel";
import type { CreateApplicationFromResearchContext } from "@/lib/research/readiness";
import {
  BrandMark,
  EmptyStatePanel,
  ErrorStateBanner,
  StatusPill,
} from "@/components/design-system";
import {
  buildGreetingName,
  DASHBOARD_SORT_OPTIONS,
  type DashboardSortKey,
} from "@/lib/workspace/dashboard-helpers";
import {
  buildDashboardOverview,
  classifyApplicationStatus,
  formatMonthDay,
  formatPendingActionCount,
  type EffectiveStatusKey,
} from "@/lib/workspace/dashboard-overview";
import { resolveResumeAction } from "@/lib/workspace/resume-action";
import type {
  ApplicationSummary,
  ApplicationTypeSummary,
  SystemRequirementSummary,
} from "@/lib/workspace/server-queries";

type EffectiveFilterKey = "all" | "draft" | "needs_attention" | "stale" | "ready";

const ONBOARDING_STEPS = [
  {
    step: "01",
    icon: CheckSquare,
    title: "Select type & confirm rules",
    description:
      "Start with a catalog type or extract rules from official guidelines, then explicitly confirm each requirement.",
  },
  {
    step: "02",
    icon: FolderLock,
    title: "Upload documents privately",
    description:
      "Files upload directly into owner-scoped private storage tied exclusively to your verified account.",
  },
  {
    step: "03",
    icon: FileSearch,
    title: "Verify & resolve findings",
    description:
      "Run deterministic readiness checks (not approval probability) and address flagged issues safely.",
  },
] as const;

interface DashboardApplicationsProps {
  userId?: string;
  initialApplications: ApplicationSummary[];
  applicationTypes: ApplicationTypeSummary[];
  starterTemplates?: SystemRequirementSummary[];
  migration0004Pending?: boolean;
  initialLoadError: string | null;
  displayName?: string;
  userEmail?: string | null;
}

function matchesEffectiveFilter(
  key: EffectiveStatusKey,
  filter: EffectiveFilterKey,
): boolean {
  if (filter === "all") return true;
  if (filter === "draft") {
    return key === "draft" || key === "collecting_documents" || key === "verifying";
  }
  return key === filter;
}

export function DashboardApplications({
  userId,
  initialApplications,
  applicationTypes,
  starterTemplates = [],
  migration0004Pending = false,
  initialLoadError,
  displayName = "Applicant",
  userEmail = null,
}: DashboardApplicationsProps) {
  const router = useRouter();
  const [applications, setApplications] =
    React.useState<ApplicationSummary[]>(initialApplications);
  const [trackedInitialApps, setTrackedInitialApps] =
    React.useState<ApplicationSummary[]>(initialApplications);
  if (initialApplications !== trackedInitialApps) {
    setTrackedInitialApps(initialApplications);
    setApplications(initialApplications);
  }
  const [sidebarCollapsed, setSidebarCollapsed] = React.useState(false);
  const [mobileNavOpen, setMobileNavOpen] = React.useState(false);

  React.useEffect(() => {
    if (!mobileNavOpen) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setMobileNavOpen(false);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [mobileNavOpen]);

  const [createOpen, setCreateOpen] = React.useState(false);
  const [pendingResearchContext, setPendingResearchContext] =
    React.useState<CreateApplicationFromResearchContext | null>(null);
  const [searchQuery, setSearchQuery] = React.useState("");
  const [statusFilter, setStatusFilter] =
    React.useState<EffectiveFilterKey>("all");
  const [sortBy, setSortBy] =
    React.useState<DashboardSortKey>("updated_desc");
  const [activeNav, setActiveNav] = React.useState<"dashboard" | "applications">(
    "dashboard",
  );

  // Sync Dashboard vs Applications view with URL query (`?view=applications`)
  // so sidebar clicks, bookmarks, and browser Back/Forward all work cleanly.
  React.useEffect(() => {
    function readViewFromUrl() {
      const params = new URLSearchParams(window.location.search);
      setActiveNav(
        params.get("view") === "applications" ? "applications" : "dashboard",
      );
    }
    readViewFromUrl();
    window.addEventListener("popstate", readViewFromUrl);
    return () => window.removeEventListener("popstate", readViewFromUrl);
  }, []);

  function navigateSection(next: "dashboard" | "applications") {
    setActiveNav(next);
    const targetUrl =
      next === "applications" ? "/dashboard?view=applications" : "/dashboard";
    if (window.location.pathname + window.location.search !== targetUrl) {
      window.history.pushState({ view: next }, "", targetUrl);
    }
  }

  const initials =
    displayName
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((p) => p[0]?.toUpperCase() ?? "")
      .join("") || "U";
  const firstName = buildGreetingName(displayName);

  const overview = React.useMemo(
    () => buildDashboardOverview(applications),
    [applications],
  );

  const classifiedEntries = React.useMemo(
    () =>
      applications.map((app) => ({
        app,
        classified: classifyApplicationStatus(app),
        resume: resolveResumeAction(app),
      })),
    [applications],
  );

  const filterCounts = React.useMemo(() => {
    let draft = 0;
    let needsAttention = 0;
    let stale = 0;
    let ready = 0;
    for (const entry of classifiedEntries) {
      if (entry.classified.isStrictlyReady) ready += 1;
      else if (entry.classified.key === "stale") stale += 1;
      else if (entry.classified.key === "needs_attention") needsAttention += 1;
      else draft += 1;
    }
    return { all: classifiedEntries.length, draft, needsAttention, stale, ready };
  }, [classifiedEntries]);

  const statusFilterPills = React.useMemo(() => {
    const pills: Array<{ key: EffectiveFilterKey; label: string; count: number }> = [
      { key: "all", label: "All", count: filterCounts.all },
      { key: "draft", label: "Draft", count: filterCounts.draft },
    ];
    if (filterCounts.needsAttention > 0 || statusFilter === "needs_attention") {
      pills.push({
        key: "needs_attention",
        label: "Needs attention",
        count: filterCounts.needsAttention,
      });
    }
    if (filterCounts.stale > 0 || statusFilter === "stale") {
      pills.push({
        key: "stale",
        label: "Needs revalidation",
        count: filterCounts.stale,
      });
    }
    pills.push({ key: "ready", label: "Ready", count: filterCounts.ready });
    return pills;
  }, [filterCounts, statusFilter]);

  const visibleEntries = React.useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const filtered = classifiedEntries.filter(({ app, classified }) => {
      const matchesQuery =
        !q ||
        app.title.toLowerCase().includes(q) ||
        (app.application_type_name?.toLowerCase().includes(q) ?? false);
      return matchesQuery && matchesEffectiveFilter(classified.key, statusFilter);
    });

    const sorted = [...filtered];
    sorted.sort((a, b) => {
      if (sortBy === "title_asc") {
        return a.app.title.localeCompare(b.app.title);
      }
      if (sortBy === "status") {
        const rank = (k: EffectiveStatusKey) =>
          k === "needs_attention"
            ? 0
            : k === "stale"
              ? 1
              : k === "verifying"
                ? 2
                : k === "collecting_documents"
                  ? 3
                  : k === "draft"
                    ? 4
                    : 5;
        const diffRank = rank(a.classified.key) - rank(b.classified.key);
        if (diffRank !== 0) return diffRank;
      }
      const diff =
        new Date(b.app.updated_at).getTime() -
        new Date(a.app.updated_at).getTime();
      return sortBy === "updated_asc" ? -diff : diff;
    });
    return sorted;
  }, [classifiedEntries, searchQuery, statusFilter, sortBy]);

  function handleCreated(
    created: ApplicationSummary,
    meta?: { fromResearch?: boolean; importedCount?: number },
  ) {
    setApplications((prev) => [created, ...prev]);
    setCreateOpen(false);
    setPendingResearchContext(null);
    if (meta?.fromResearch) {
      const qs = new URLSearchParams({ tab: "requirements" });
      if (typeof meta.importedCount === "number") {
        qs.set("imported", String(meta.importedCount));
      }
      router.push(`/dashboard/applications/${created.id}?${qs.toString()}`);
    } else {
      router.push(`/dashboard/applications/${created.id}`);
    }
    router.refresh();
  }

  function renderNavItems(compact: boolean, closeDrawer?: () => void) {
    const items: Array<{
      key: "dashboard" | "applications";
      label: string;
      icon: typeof LayoutDashboard;
    }> = [
      { key: "dashboard", label: "Dashboard", icon: LayoutDashboard },
      { key: "applications", label: "Applications", icon: FolderKanban },
    ];

    return (
      <nav aria-label="Dashboard navigation" className="flex flex-col gap-1">
        {items.map((item) => {
          const Icon = item.icon;
          const isActive = activeNav === item.key;
          return (
            <button
              key={item.key}
              type="button"
              aria-current={isActive ? "page" : undefined}
              title={compact ? item.label : undefined}
              onClick={() => {
                navigateSection(item.key);
                closeDrawer?.();
              }}
              className={cn(
                "flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm font-medium ss-transition",
                compact && "justify-center px-2",
                isActive
                  ? "bg-electric-tint font-semibold text-electric"
                  : "text-ink-muted hover:bg-porcelain-recessed hover:text-ink",
              )}
            >
              <Icon className="size-4 shrink-0" aria-hidden="true" />
              {!compact ? <span>{item.label}</span> : null}
            </button>
          );
        })}
      </nav>
    );
  }

  function renderEmptyOnboarding() {
    return (
      <section
        id="applications"
        className="space-y-6 rounded-2xl border border-rule-strong bg-card p-6 shadow-[var(--shadow-paper)] sm:p-8"
      >
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="max-w-xl space-y-2">
            <StatusPill tone="neutral">No applications yet</StatusPill>
            <h2 className="text-xl font-bold tracking-tight text-ink sm:text-2xl">
              Prepare your first application{" "}
              <span className="font-serif text-[1.1em] font-normal italic text-electric">
                with confidence
              </span>
            </h2>
            <p className="text-sm leading-relaxed text-ink-muted">
              SUBMITSAFE builds a structured document checklist so you can catch
              missing files, validity issues, and mismatched details before
              submitting to an admissions or scholarship portal.
            </p>
          </div>

          <button
            type="button"
            onClick={() => setCreateOpen(true)}
            className="inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-lg bg-electric px-4 text-sm font-semibold text-white ss-transition hover:bg-electric-hover"
          >
            Create your first application
            <ArrowRight className="size-4" aria-hidden="true" />
          </button>
        </div>

        <div className="grid gap-4 border-t border-rule pt-6 md:grid-cols-3">
          {ONBOARDING_STEPS.map((item) => {
            const Icon = item.icon;
            return (
              <div
                key={item.step}
                className="space-y-2.5 rounded-xl border border-rule bg-porcelain p-4"
              >
                <div className="flex items-center justify-between">
                  <span className="grid size-8 place-items-center rounded-lg border border-electric-tint bg-electric-wash text-electric">
                    <Icon className="size-4" aria-hidden="true" />
                  </span>
                  <span className="font-mono text-[11px] text-ink-subtle">
                    Step {item.step}
                  </span>
                </div>
                <h3 className="text-sm font-semibold text-ink">{item.title}</h3>
                <p className="text-xs leading-relaxed text-ink-muted">
                  {item.description}
                </p>
              </div>
            );
          })}
        </div>
      </section>
    );
  }

  function renderDashboardView() {
    return (
      <div className="flex flex-col gap-6">
        {/* Prominent AI Research, Intake Chatbot & Document Acquisition Starting Experience */}
        <ResearchWorkspacePanel
          key={userId ?? "anonymous"}
          userId={userId}
          applications={applications.map((a) => ({ id: a.id, title: a.title }))}
          onCreateApplicationClick={(ctx) => {
            setPendingResearchContext(ctx ?? null);
            setCreateOpen(true);
          }}
        />

        {/* Existing Applications Overview Header */}
        <section className="flex flex-col gap-3 border-t border-rule pt-6 sm:flex-row sm:items-end sm:justify-between">
          <div className="space-y-1">
            <h2 className="text-xl font-bold leading-tight tracking-[-0.02em] text-ink sm:text-2xl">
              {firstName ? (
                <>
                  Your applications,{" "}
                  <span className="font-serif text-[1.08em] font-normal italic text-electric">
                    {firstName}
                  </span>
                </>
              ) : (
                <>Your applications</>
              )}
            </h2>
            <p className="text-sm text-ink-muted">
              Track uploaded documents, verification runs, and readiness checks.
            </p>
          </div>
          {applications.length > 0 ? (
            <button
              type="button"
              onClick={() => setCreateOpen(true)}
              className="inline-flex h-9 w-fit shrink-0 items-center justify-center gap-1.5 rounded-lg border border-rule-strong bg-card px-3.5 text-xs font-semibold text-ink ss-transition hover:border-ink"
            >
              <Plus className="size-3.5" aria-hidden="true" />
              Create application
            </button>
          ) : null}
        </section>

        {applications.length === 0 ? (
          renderEmptyOnboarding()
        ) : (
          <>
            {/* Compact 3-Metric Row */}
            <section
              aria-label="Application overview metrics"
              className="grid grid-cols-3 gap-3 sm:gap-4"
            >
              <div className="rounded-xl border border-rule bg-card px-4 py-4 sm:px-5">
                <div className="text-xs font-medium text-ink-subtle sm:text-[13px]">
                  Applications
                </div>
                <div className="mt-1.5 text-2xl font-bold tracking-tight text-ink tabular-nums sm:text-[28px]">
                  {overview.totalCount}
                </div>
              </div>
              <div className="rounded-xl border border-rule bg-card px-4 py-4 sm:px-5">
                <div className="text-xs font-medium text-ink-subtle sm:text-[13px]">
                  Ready
                </div>
                <div className="mt-1.5 text-2xl font-bold tracking-tight text-ink tabular-nums sm:text-[28px]">
                  {overview.readyCount}
                </div>
              </div>
              <div className="rounded-xl border border-rule bg-card px-4 py-4 sm:px-5">
                <div className="text-xs font-medium text-ink-subtle sm:text-[13px]">
                  In progress
                </div>
                <div className="mt-1.5 text-2xl font-bold tracking-tight text-ink tabular-nums sm:text-[28px]">
                  {overview.inProgressCount}
                </div>
              </div>
            </section>

            {/* Prominent Electric Blue Resume Card (matches Reference) */}
            {overview.resumeTarget ? (
              <section
                aria-label="Continue your journey"
                className="flex flex-col gap-4 rounded-2xl bg-electric px-5 py-5 text-white sm:flex-row sm:items-center sm:justify-between sm:px-7 sm:py-6"
              >
                <div className="min-w-0 space-y-1">
                  <div className="font-mono text-[10.5px] font-semibold tracking-[0.09em] text-white/80 uppercase">
                    Pick up where you left off
                  </div>
                  <h2 className="text-lg font-bold tracking-tight text-white sm:text-[21px]">
                    {overview.resumeTarget.app.title}
                  </h2>
                  <p className="text-[13.5px] text-white/88">
                    {overview.resumeTarget.nextStepText}
                  </p>
                </div>

                <Link
                  href={overview.resumeTarget.action.href}
                  className="inline-flex h-10 w-fit shrink-0 items-center justify-center gap-1.5 rounded-lg bg-white px-5 text-sm font-semibold text-electric ss-transition hover:bg-electric-wash"
                >
                  Continue
                  <ArrowRight className="size-4" aria-hidden="true" />
                </Link>
              </section>
            ) : (
              <section
                aria-label="All applications ready"
                className="flex flex-col gap-3 rounded-2xl border border-success-border bg-success-bg px-5 py-5 sm:flex-row sm:items-center sm:justify-between sm:px-6"
              >
                <div className="flex items-start gap-3">
                  <CheckCircle2
                    className="mt-0.5 size-5 shrink-0 text-success"
                    aria-hidden="true"
                  />
                  <div>
                    <h2 className="text-base font-bold text-ink">
                      All active applications are verified ready
                    </h2>
                    <p className="text-xs text-ink-muted">
                      Review reports before submitting to each portal.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => navigateSection("applications")}
                  className="inline-flex h-9 w-fit shrink-0 items-center gap-1.5 rounded-lg border border-success-border bg-card px-4 text-xs font-semibold text-ink hover:border-ink"
                >
                  View all applications
                  <ArrowRight className="size-3.5" aria-hidden="true" />
                </button>
              </section>
            )}

            {/* Two-Column Coordinated Panels (Phase 07D.1 — follows SUBMITSAFE_Dashboard_Panels_Reference.png) */}
            <div className="grid gap-5 md:grid-cols-2">
              {/* Left Panel — Needs your attention */}
              <section
                aria-labelledby="dash-attn-heading"
                className="flex flex-col rounded-2xl border border-rule-strong/70 bg-card p-5 sm:p-6"
              >
                <div className="flex items-center gap-3.5 border-b border-rule pb-4">
                  <span
                    aria-hidden="true"
                    className="grid size-9 shrink-0 place-items-center rounded-lg bg-warning-bg text-warning"
                  >
                    <AlertTriangle className="size-[18px]" />
                  </span>
                  <div className="min-w-0">
                    <h2
                      id="dash-attn-heading"
                      className="text-[16px] font-bold leading-tight tracking-[-0.015em] text-ink"
                    >
                      Needs your attention
                    </h2>
                    <p className="mt-0.5 text-[12.5px] text-ink-subtle">
                      {formatPendingActionCount(overview.attentionItems.length)}
                    </p>
                  </div>
                </div>

                {overview.attentionItems.length === 0 ? (
                  <div className="flex flex-1 flex-col items-start justify-center py-6">
                    <p className="text-[13.5px] font-medium text-ink">
                      All clear beyond your active step
                    </p>
                    <p className="mt-1 text-[12.5px] text-ink-muted">
                      No other pending requirements or blocking findings right now.
                    </p>
                  </div>
                ) : (
                  <div className="mt-4 flex flex-col divide-y divide-rule">
                    {overview.attentionItems.map((item) => {
                      const isBlocking = item.kind === "blocking";
                      return (
                        <div
                          key={item.id}
                          className="py-3 first:pt-1 last:pb-1"
                        >
                          <div
                            className={cn(
                              "border-l-[3px] pl-4",
                              isBlocking
                                ? "border-l-error"
                                : "border-l-warning",
                            )}
                          >
                            <div
                              className={cn(
                                "font-mono text-[10.5px] font-semibold tracking-[0.06em] uppercase",
                                isBlocking ? "text-error" : "text-warning",
                              )}
                            >
                              {item.categoryLabel}
                            </div>
                            <h3 className="mt-1 text-[15px] font-bold tracking-tight text-ink">
                              {item.appTitle}
                            </h3>
                            <p className="mt-1 max-w-sm text-[13px] leading-relaxed text-ink-muted">
                              {item.description}
                            </p>
                            <Link
                              href={item.action.href}
                              className="mt-3.5 inline-flex h-9 items-center gap-1.5 rounded-lg bg-electric-wash px-4 text-[13px] font-semibold text-electric ss-transition hover:bg-electric-tint focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-electric"
                            >
                              {item.action.label}
                              <ArrowRight
                                className="size-3.5"
                                aria-hidden="true"
                              />
                            </Link>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>

              {/* Right Panel — Recently updated */}
              <section
                aria-labelledby="dash-recent-heading"
                className="flex flex-col rounded-2xl border border-rule-strong/70 bg-card p-5 sm:p-6"
              >
                <div className="flex items-center gap-3.5 border-b border-rule pb-4">
                  <span
                    aria-hidden="true"
                    className="grid size-9 shrink-0 place-items-center rounded-lg bg-electric-wash text-electric"
                  >
                    <Clock className="size-[18px]" />
                  </span>
                  <div className="min-w-0">
                    <h2
                      id="dash-recent-heading"
                      className="text-[16px] font-bold leading-tight tracking-[-0.015em] text-ink"
                    >
                      Recently updated
                    </h2>
                    <p className="mt-0.5 text-[12.5px] text-ink-subtle">
                      Your latest applications
                    </p>
                  </div>
                </div>

                {overview.recentUpdates.length === 0 ? (
                  <div className="flex flex-1 items-center py-6 text-[13px] text-ink-muted">
                    No recently updated applications yet.
                  </div>
                ) : (
                  <ul className="flex flex-1 flex-col divide-y divide-rule">
                    {overview.recentUpdates.map((item) => (
                      <li key={item.appId}>
                        <Link
                          href={item.href}
                          className="group -mx-2 flex items-center gap-3 rounded-lg px-2 py-3.5 ss-transition hover:bg-porcelain focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-electric"
                        >
                          <span
                            aria-hidden="true"
                            className="grid size-9 shrink-0 place-items-center rounded-lg bg-porcelain-recessed text-ink-muted"
                          >
                            <FileText className="size-4" />
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-[14px] font-bold tracking-tight text-ink group-hover:text-electric">
                              {item.appTitle}
                            </div>
                            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12px] text-ink-subtle">
                              <StatusPill tone={item.statusTone}>
                                {item.statusLabel}
                              </StatusPill>
                              <span className="tabular-nums">
                                {formatMonthDay(item.updatedAt)}
                              </span>
                              {item.findingNote ? (
                                <>
                                  <span
                                    aria-hidden="true"
                                    className="text-rule-strong"
                                  >
                                    ·
                                  </span>
                                  <span className="font-medium text-ink-muted">
                                    {item.findingNote}
                                  </span>
                                </>
                              ) : null}
                            </div>
                          </div>
                          <ChevronRight
                            className="size-4 shrink-0 text-electric transition-transform duration-150 group-hover:translate-x-0.5"
                            aria-hidden="true"
                          />
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}

                <div className="mt-auto border-t border-rule pt-4 text-center">
                  <button
                    type="button"
                    onClick={() => navigateSection("applications")}
                    className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-electric ss-transition hover:text-electric-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-electric"
                  >
                    View all applications
                    <ArrowRight className="size-3.5" aria-hidden="true" />
                  </button>
                </div>
              </section>
            </div>
          </>
        )}
      </div>
    );
  }

  function renderApplicationsView() {
    return (
      <div className="flex flex-col gap-5">
        {/* Header (matches Applications Reference) */}
        <section className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1">
            <h1 className="text-[28px] font-bold leading-tight tracking-[-0.03em] text-ink sm:text-[34px]">
              Your{" "}
              <span className="font-serif text-[1.12em] font-normal italic text-electric">
                applications
              </span>
            </h1>
            <p className="text-sm text-ink-muted">
              Manage and track all your applications.
            </p>
          </div>

          <button
            type="button"
            onClick={() => setCreateOpen(true)}
            className="inline-flex h-10 w-fit shrink-0 items-center justify-center gap-1.5 rounded-lg bg-electric px-4 text-sm font-semibold text-white ss-transition hover:bg-electric-hover"
          >
            <Plus className="size-4" aria-hidden="true" />
            Create application
          </button>
        </section>

        {applications.length === 0 ? (
          renderEmptyOnboarding()
        ) : (
          <>
            {/* Status Filter Pills with live counts */}
            <div
              className="flex flex-wrap items-center gap-2"
              role="group"
              aria-label="Filter applications by status"
            >
              {statusFilterPills.map((pill) => {
                const isActive = statusFilter === pill.key;
                return (
                  <button
                    key={pill.key}
                    type="button"
                    aria-pressed={isActive}
                    onClick={() => setStatusFilter(pill.key)}
                    className={cn(
                      "rounded-lg px-3.5 py-1.5 text-[13px] font-medium ss-transition",
                      isActive
                        ? "bg-electric-tint font-semibold text-electric"
                        : "text-ink-muted hover:bg-porcelain-recessed hover:text-ink",
                    )}
                  >
                    {pill.label}{" "}
                    <span className="tabular-nums">({pill.count})</span>
                  </button>
                );
              })}
            </div>

            {/* Full-width Search + Right Sort Dropdown */}
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
              <div className="relative min-w-0 flex-1">
                <Search
                  className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-ink-subtle"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search applications..."
                  aria-label="Search applications"
                  className="h-10 w-full rounded-xl border border-rule-strong bg-card pl-10 pr-3.5 text-sm text-ink placeholder:text-ink-subtle outline-none focus:border-electric focus:ring-3 focus:ring-electric-tint"
                />
              </div>

              <label htmlFor="applications-sort" className="sr-only">
                Sort applications
              </label>
              <select
                id="applications-sort"
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as DashboardSortKey)}
                className="h-10 w-full shrink-0 rounded-xl border border-rule-strong bg-card px-3.5 text-sm font-medium text-ink outline-none focus:border-electric focus:ring-3 focus:ring-electric-tint sm:w-[190px]"
              >
                {DASHBOARD_SORT_OPTIONS.map((opt) => (
                  <option key={opt.key} value={opt.key}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            {/* Compact Single-Row List (stacked cleanly on mobile, no grid/list toggle) */}
            {visibleEntries.length === 0 ? (
              <EmptyStatePanel
                title={
                  searchQuery.trim()
                    ? "No matching applications"
                    : "No applications in this status"
                }
                description={
                  searchQuery.trim()
                    ? "Try a different search term or reset your active filters."
                    : "Switch status back to All to view every application."
                }
                action={
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery("");
                      setStatusFilter("all");
                    }}
                    className="inline-flex h-8 items-center rounded-lg border border-rule-strong bg-card px-3 text-xs font-semibold text-ink hover:border-ink"
                  >
                    Clear filters
                  </button>
                }
              />
            ) : (
              <div className="flex flex-col gap-2.5" role="list">
                {visibleEntries.map(({ app, classified, resume }) => {
                  const hasScore = typeof app.latest_readiness_score === "number";
                  return (
                    <Link
                      key={app.id}
                      role="listitem"
                      href={resume.href}
                      className="group flex flex-col gap-3 rounded-xl border border-rule-strong bg-card px-4 py-4 ss-transition hover:border-electric/60 sm:flex-row sm:items-center sm:justify-between sm:gap-5 sm:px-5"
                    >
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="truncate text-[15px] font-bold tracking-tight text-ink group-hover:text-electric">
                          {app.title}
                        </div>
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12.5px] text-ink-muted">
                          <span>{classified.subtitle}</span>
                          {hasScore && !classified.hasZeroConfirmedRequirements ? (
                            <>
                              <span
                                aria-hidden="true"
                                className="text-rule-strong"
                              >
                                ·
                              </span>
                              <span className="font-mono text-[11.5px] tabular-nums">
                                Score {app.latest_readiness_score}/100
                              </span>
                            </>
                          ) : null}
                          {classified.findingNote ? (
                            <>
                              <span
                                aria-hidden="true"
                                className="text-rule-strong"
                              >
                                ·
                              </span>
                              <span
                                className={cn(
                                  "font-medium",
                                  classified.findingTone === "err"
                                    ? "text-error"
                                    : classified.findingTone === "warn"
                                      ? "text-warning"
                                      : "text-ink-subtle",
                                )}
                              >
                                {classified.findingNote}
                              </span>
                            </>
                          ) : null}
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-4 sm:justify-end sm:gap-6">
                        <span
                          className="min-w-[34px] text-left font-mono text-[13px] text-ink-muted tabular-nums sm:text-right"
                          aria-label={
                            classified.hasZeroConfirmedRequirements
                              ? "Requirements not confirmed yet"
                              : `Uploaded documents ratio ${classified.uploadRatioLabel}`
                          }
                        >
                          {classified.uploadRatioLabel}
                        </span>

                        <div className="min-w-[92px] sm:flex sm:justify-center">
                          <StatusPill tone={classified.tone}>
                            {classified.label}
                          </StatusPill>
                        </div>

                        <ArrowRight
                          className="size-4 shrink-0 text-electric transition-transform duration-150 group-hover:translate-x-0.5"
                          aria-hidden="true"
                        />
                      </div>
                    </Link>
                  );
                })}
              </div>
            )}
          </>
        )}
      </div>
    );
  }

  return (
    <div className="flex min-h-dvh w-full bg-background text-foreground lg:h-dvh lg:overflow-hidden">
      {/* Left Desktop Collapsible Sidebar (matches WorkspaceShell) */}
      <aside
        className={cn(
          "hidden h-full shrink-0 flex-col overflow-hidden border-r border-rule bg-card transition-[width] duration-200 ease-[var(--ease-porcelain)] lg:flex",
          sidebarCollapsed ? "w-[72px]" : "w-[228px]",
        )}
      >
        <div
          className={cn(
            "flex h-16 shrink-0 items-center border-b border-rule px-4",
            sidebarCollapsed ? "justify-center" : "justify-between",
          )}
        >
          <Link
            href="/dashboard"
            aria-label="SUBMITSAFE dashboard"
            className="inline-flex items-center gap-2"
          >
            <BrandMark size="sm" showWordmark={false} />
            {!sidebarCollapsed ? (
              <span className="text-[19px] font-bold tracking-[-0.04em] text-ink">
                submitsafe<span className="text-electric">.</span>
              </span>
            ) : null}
          </Link>
          {!sidebarCollapsed ? (
            <button
              type="button"
              onClick={() => setSidebarCollapsed(true)}
              aria-label="Collapse sidebar"
              className="grid size-7 place-items-center rounded-md text-ink-subtle ss-transition hover:bg-porcelain hover:text-ink"
            >
              <PanelLeftClose className="size-4" aria-hidden="true" />
            </button>
          ) : null}
        </div>

        <div className="flex min-h-0 flex-1 flex-col justify-between p-3">
          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto">
            {sidebarCollapsed ? (
              <button
                type="button"
                onClick={() => setSidebarCollapsed(false)}
                aria-label="Expand sidebar"
                className="mx-auto grid size-9 place-items-center rounded-lg border border-rule text-ink-muted hover:border-ink hover:text-ink"
              >
                <PanelLeftOpen className="size-4" aria-hidden="true" />
              </button>
            ) : null}
            {renderNavItems(sidebarCollapsed)}
          </div>

          <div className="shrink-0 space-y-2 border-t border-rule pt-3">
            <div
              className={cn(
                "flex items-center gap-2.5 rounded-lg px-2 py-1.5",
                sidebarCollapsed && "justify-center px-0",
              )}
            >
              <span
                aria-hidden="true"
                className="grid size-8 shrink-0 place-items-center rounded-full bg-electric-tint font-mono text-xs font-semibold text-electric"
              >
                {initials}
              </span>
              {!sidebarCollapsed ? (
                <div className="min-w-0">
                  <div className="truncate text-xs font-semibold text-ink">
                    {displayName}
                  </div>
                  {userEmail && userEmail !== displayName ? (
                    <div className="truncate text-[11px] text-ink-subtle">
                      {userEmail}
                    </div>
                  ) : null}
                </div>
              ) : null}
            </div>
            {!sidebarCollapsed ? (
              <div className="px-1">
                <SignOutButton />
              </div>
            ) : null}
          </div>
        </div>
      </aside>

      {/* Main Column */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col lg:h-full lg:overflow-hidden">
        {/* Mobile Header */}
        <header className="sticky top-0 z-30 flex h-14 shrink-0 items-center justify-between gap-3 border-b border-rule bg-card/95 px-4 backdrop-blur-sm lg:hidden">
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Open navigation menu"
              className="grid size-9 place-items-center rounded-lg border border-rule-strong bg-card text-ink"
            >
              <Menu className="size-4" aria-hidden="true" />
            </button>
            <span className="text-[17px] font-bold tracking-[-0.04em] text-ink">
              submitsafe<span className="text-electric">.</span>
            </span>
          </div>

          <button
            type="button"
            onClick={() => setCreateOpen(true)}
            className="inline-flex h-8 items-center gap-1 rounded-lg bg-electric px-2.5 text-xs font-semibold text-white"
          >
            <Plus className="size-3.5" aria-hidden="true" />
            New
          </button>
        </header>

        <main className="min-h-0 flex-1 lg:overflow-y-auto">
          <div className="mx-auto flex w-full max-w-[960px] flex-col gap-5 px-4 py-6 sm:px-6 lg:px-10 lg:py-10">
            {/* Load Error Banner */}
            {initialLoadError ? (
              <ErrorStateBanner
                title="Could not load applications"
                message={initialLoadError}
                onRetry={() => router.refresh()}
              />
            ) : null}

            {/* Migration 0004 pending notice */}
            {migration0004Pending ? (
              <div
                role="status"
                className="flex items-start gap-3 rounded-xl border border-warning-border bg-warning-bg px-4 py-3 text-xs text-ink"
              >
                <AlertTriangle
                  className="mt-0.5 size-4 shrink-0 text-warning"
                  aria-hidden="true"
                />
                <p className="leading-relaxed text-ink-muted">
                  <strong className="font-semibold text-warning">
                    Some checklist metrics are unavailable:
                  </strong>{" "}
                  Migration{" "}
                  <code className="font-mono text-[11px] text-ink">
                    202612290004
                  </code>{" "}
                  is not yet confirmed applied on the linked Supabase project.
                  Application creation and workspace navigation still work.
                </p>
              </div>
            ) : null}

            {activeNav === "applications"
              ? renderApplicationsView()
              : renderDashboardView()}
          </div>
        </main>
      </div>

      {/* Mobile Navigation Drawer */}
      {mobileNavOpen ? (
        <div
          className="fixed inset-0 z-50 flex bg-ink/50 backdrop-blur-[2px] lg:hidden"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) {
              setMobileNavOpen(false);
            }
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Dashboard navigation menu"
            className="flex h-full w-[264px] max-w-[82vw] flex-col justify-between border-r border-rule-strong bg-card p-4 shadow-[var(--shadow-sheet)]"
          >
            <div className="space-y-4">
              <div className="flex items-center justify-between border-b border-rule pb-3">
                <span className="text-[18px] font-bold tracking-[-0.04em] text-ink">
                  submitsafe<span className="text-electric">.</span>
                </span>
                <button
                  type="button"
                  onClick={() => setMobileNavOpen(false)}
                  aria-label="Close navigation menu"
                  className="grid size-8 place-items-center rounded-lg border border-rule text-ink-muted"
                >
                  <X className="size-4" aria-hidden="true" />
                </button>
              </div>
              {renderNavItems(false, () => setMobileNavOpen(false))}
            </div>

            <div className="space-y-3 border-t border-rule pt-3">
              <div className="min-w-0">
                <div className="truncate text-xs font-semibold text-ink">
                  {displayName}
                </div>
                {userEmail && userEmail !== displayName ? (
                  <div className="truncate text-[11px] text-ink-subtle">
                    {userEmail}
                  </div>
                ) : null}
              </div>
              <SignOutButton />
            </div>
          </div>
        </div>
      ) : null}

      {/* Guided 3-Step Application Creation Dialog */}
      <CreateApplicationFlow
        open={createOpen}
        onClose={() => {
          setCreateOpen(false);
          setPendingResearchContext(null);
        }}
        applicationTypes={applicationTypes}
        starterTemplates={starterTemplates}
        researchContext={pendingResearchContext}
        onCreated={handleCreated}
      />
    </div>
  );
}
