"use client";

import {
  AlertTriangle,
  ArrowRight,
  CheckSquare,
  FileSearch,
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
import {
  BrandMark,
  EmptyStatePanel,
  ErrorStateBanner,
  StatusPill,
} from "@/components/design-system";
import {
  buildGreetingName,
  DASHBOARD_SORT_OPTIONS,
  DASHBOARD_STATUS_FILTERS,
  filterAndSortApplications,
  formatShortDate,
  getApplicationStatusMeta,
  type DashboardSortKey,
  type DashboardStatusFilter,
} from "@/lib/workspace/dashboard-helpers";
import { resolveResumeAction } from "@/lib/workspace/resume-action";
import type {
  ApplicationSummary,
  ApplicationTypeSummary,
  SystemRequirementSummary,
} from "@/lib/workspace/server-queries";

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
  initialApplications: ApplicationSummary[];
  applicationTypes: ApplicationTypeSummary[];
  starterTemplates?: SystemRequirementSummary[];
  migration0004Pending?: boolean;
  initialLoadError: string | null;
  displayName?: string;
  userEmail?: string | null;
}

export function DashboardApplications({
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
  const [searchQuery, setSearchQuery] = React.useState("");
  const [statusFilter, setStatusFilter] =
    React.useState<DashboardStatusFilter>("all");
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

  const visibleApplications = React.useMemo(
    () =>
      filterAndSortApplications(applications, {
        query: searchQuery,
        statusFilter,
        sortBy,
      }),
    [applications, searchQuery, statusFilter, sortBy],
  );

  function handleCreated(created: ApplicationSummary) {
    setApplications((prev) => [created, ...prev]);
    setCreateOpen(false);
    router.push(`/dashboard/applications/${created.id}`);
    router.refresh();
  }

  function renderNavItems(compact: boolean, closeDrawer?: () => void) {
    const items: Array<{
      key: "dashboard" | "applications";
      label: string;
      icon: typeof LayoutDashboard;
      href: string;
    }> = [
      {
        key: "dashboard",
        label: "Dashboard",
        icon: LayoutDashboard,
        href: "/dashboard",
      },
      {
        key: "applications",
        label: "Applications",
        icon: FolderKanban,
        href: "/dashboard?view=applications",
      },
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
            className="inline-flex items-center gap-1.5"
          >
            {sidebarCollapsed ? (
              <BrandMark size="sm" showWordmark={false} />
            ) : (
              <span className="text-[19px] font-bold tracking-[-0.04em] text-ink">
                submitsafe<span className="text-electric">.</span>
              </span>
            )}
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
        <div className="mx-auto flex w-full max-w-[1100px] flex-col gap-6 px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
          {/* Header (adapts cleanly to Dashboard vs Applications management view) */}
          <section className="flex flex-col gap-4 border-b border-rule pb-5 sm:flex-row sm:items-end sm:justify-between">
            <div className="space-y-1">
              <h1 className="text-3xl font-bold tracking-[-0.03em] text-ink sm:text-[32px]">
                {activeNav === "applications" ? (
                  <>
                    Your{" "}
                    <span className="font-serif text-[1.1em] font-normal italic text-electric">
                      applications
                    </span>
                  </>
                ) : (
                  <>
                    {firstName ? `Welcome back, ` : "Your "}
                    <span className="font-serif text-[1.1em] font-normal italic text-electric">
                      {firstName ? `${firstName}` : "applications"}
                    </span>
                  </>
                )}
              </h1>
              <p className="max-w-xl text-sm leading-relaxed text-ink-muted">
                {activeNav === "applications"
                  ? "Search, filter, sort, and open any application checklist or readiness review."
                  : "Organize your required documents, confirm official rules, and review deterministic readiness checks before submitting."}
              </p>
            </div>

            <button
              type="button"
              onClick={() => setCreateOpen(true)}
              className="inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-lg bg-electric px-4 text-sm font-semibold text-white ss-transition hover:bg-electric-hover"
            >
              <Plus className="size-4" aria-hidden="true" />
              Create application
            </button>
          </section>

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

          {/* Applications Section OR New Student Empty State */}
          {applications.length === 0 ? (
            <section
              id="applications"
              className="space-y-6 rounded-2xl border border-rule-strong bg-card p-6 shadow-[var(--shadow-paper)] sm:p-8"
            >
              <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                <div className="space-y-2 max-w-xl">
                  <StatusPill tone="neutral">No applications yet</StatusPill>
                  <h2 className="text-xl font-bold tracking-tight text-ink sm:text-2xl">
                    Prepare your first application{" "}
                    <span className="font-serif text-[1.1em] font-normal italic text-electric">
                      with confidence
                    </span>
                  </h2>
                  <p className="text-sm leading-relaxed text-ink-muted">
                    SUBMITSAFE builds a structured document checklist so you can
                    catch missing files, validity issues, and mismatched details
                    before submitting to an admissions or scholarship portal.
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
                      <h3 className="text-sm font-semibold text-ink">
                        {item.title}
                      </h3>
                      <p className="text-xs leading-relaxed text-ink-muted">
                        {item.description}
                      </p>
                    </div>
                  );
                })}
              </div>
            </section>
          ) : (
            <section id="applications" className="space-y-4">
              {/* Toolbar: Heading, Search, Status Filter, Sort */}
              <div className="flex flex-col gap-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-base font-bold tracking-tight text-ink">
                    Your applications{" "}
                    <span className="font-mono text-xs font-normal text-ink-subtle">
                      ({visibleApplications.length}
                      {visibleApplications.length !== applications.length
                        ? ` of ${applications.length}`
                        : ""}
                      )
                    </span>
                  </h2>

                  <div className="flex items-center gap-2">
                    <label
                      htmlFor="dashboard-sort"
                      className="text-xs text-ink-subtle"
                    >
                      Sort
                    </label>
                    <select
                      id="dashboard-sort"
                      value={sortBy}
                      onChange={(e) =>
                        setSortBy(e.target.value as DashboardSortKey)
                      }
                      className="h-8 rounded-lg border border-rule-strong bg-card px-2.5 text-xs font-medium text-ink outline-none focus:border-electric focus:ring-3 focus:ring-electric-tint"
                    >
                      {DASHBOARD_SORT_OPTIONS.map((opt) => (
                        <option key={opt.key} value={opt.key}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="relative w-full sm:max-w-xs">
                    <Search
                      className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-subtle"
                      aria-hidden="true"
                    />
                    <input
                      type="search"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Search applications..."
                      aria-label="Search applications"
                      className="h-9 w-full rounded-lg border border-rule-strong bg-card pl-9 pr-3 text-sm text-ink placeholder:text-ink-subtle outline-none focus:border-electric focus:ring-3 focus:ring-electric-tint"
                    />
                  </div>

                  <div
                    className="flex flex-wrap gap-1.5"
                    role="group"
                    aria-label="Filter applications by status"
                  >
                    {DASHBOARD_STATUS_FILTERS.map((opt) => (
                      <button
                        key={opt.key}
                        type="button"
                        onClick={() => setStatusFilter(opt.key)}
                        className={cn(
                          "rounded-full border px-3 py-1 text-xs font-medium ss-transition",
                          statusFilter === opt.key
                            ? "border-electric bg-electric text-white"
                            : "border-rule-strong bg-card text-ink-muted hover:border-ink hover:text-ink",
                        )}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Application Cards Grid */}
              {visibleApplications.length === 0 ? (
                <EmptyStatePanel
                  title="No applications match your filter"
                  description="Try clearing the search box or switching status back to All."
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
                <div className="grid gap-4 md:grid-cols-2">
                  {visibleApplications.map((app) => {
                    const statusMeta = getApplicationStatusMeta(app.status);
                    const hasScore =
                      typeof app.latest_readiness_score === "number";
                    const hasConfirmed =
                      typeof app.confirmed_requirement_count === "number";
                    const hasDocs = typeof app.document_count === "number";
                    const hasIssues = typeof app.open_issue_count === "number";

                    return (
                      <article
                        key={app.id}
                        className="flex flex-col justify-between gap-4 rounded-xl border border-rule-strong bg-card p-5 shadow-[var(--shadow-paper)] ss-transition hover:border-electric/60"
                      >
                        <div className="space-y-3">
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="min-w-0 space-y-0.5">
                              <h3 className="text-base font-bold tracking-tight text-ink">
                                {app.title}
                              </h3>
                              <p className="text-xs font-medium text-ink-subtle">
                                {app.application_type_name ?? "Application"}
                              </p>
                            </div>
                            <StatusPill tone={statusMeta.tone} showDot>
                              {statusMeta.label}
                            </StatusPill>
                          </div>

                          {/* Real backend-derived metadata only — never fabricate */}
                          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-ink-muted">
                            {hasDocs ? (
                              <span className="font-mono text-[11.5px] tabular-nums">
                                {app.document_count} doc
                                {app.document_count === 1 ? "" : "s"} uploaded
                              </span>
                            ) : null}
                            {hasConfirmed &&
                            (app.confirmed_requirement_count ?? 0) > 0 ? (
                              <span className="font-mono text-[11.5px] tabular-nums">
                                {app.confirmed_requirement_count} confirmed rule
                                {app.confirmed_requirement_count === 1
                                  ? ""
                                  : "s"}
                              </span>
                            ) : null}
                            {hasScore ? (
                              <span className="font-mono text-[11.5px] font-semibold text-electric tabular-nums">
                                Score {app.latest_readiness_score}/100
                              </span>
                            ) : (
                              <span className="text-[11.5px] text-ink-subtle">
                                Not analyzed yet
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-rule pt-3.5 text-xs">
                          <div className="flex flex-wrap items-center gap-2.5 text-ink-subtle">
                            {hasIssues ? (
                              <span
                                className={cn(
                                  "font-mono text-[11px] tabular-nums",
                                  (app.open_issue_count ?? 0) > 0
                                    ? "font-semibold text-error"
                                    : "text-success",
                                )}
                              >
                                {app.open_issue_count} open issue
                                {app.open_issue_count === 1 ? "" : "s"}
                              </span>
                            ) : null}
                            {hasIssues ? (
                              <span
                                aria-hidden="true"
                                className="text-rule-strong"
                              >
                                ·
                              </span>
                            ) : null}
                            <span>Updated {formatShortDate(app.updated_at)}</span>
                          </div>

                          {(() => {
                            const resume = resolveResumeAction(app);
                            return (
                              <Link
                                href={resume.href}
                                className="inline-flex items-center gap-1.5 font-semibold text-electric ss-transition hover:text-electric-hover"
                              >
                                {resume.label}
                                <ArrowRight
                                  className="size-3.5"
                                  aria-hidden="true"
                                />
                              </Link>
                            );
                          })()}
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </section>
          )}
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
        onClose={() => setCreateOpen(false)}
        applicationTypes={applicationTypes}
        starterTemplates={starterTemplates}
        onCreated={handleCreated}
      />
    </div>
  );
}
