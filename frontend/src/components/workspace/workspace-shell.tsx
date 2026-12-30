"use client";

import {
  FolderKanban,
  LayoutDashboard,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Sparkles,
  X,
} from "lucide-react";
import Link from "next/link";
import * as React from "react";
import { cn } from "cn";
import { SignOutButton } from "@/components/dashboard/sign-out-button";
import { BrandMark } from "@/components/design-system";

export type ShellNavKey = "dashboard" | "applications";

interface WorkspaceShellProps {
  activeNav: ShellNavKey;
  onSelectNav?: (key: ShellNavKey) => void;
  userLabel?: string;
  userEmail?: string | null;
  assistantPanel?: React.ReactNode;
  assistantSheetPanel?: React.ReactNode;
  assistantOpen: boolean;
  onToggleAssistant: (open: boolean) => void;
  mobileAssistantOpen: boolean;
  onToggleMobileAssistant: (open: boolean) => void;
  children: React.ReactNode;
}

const NAV_ITEMS: readonly {
  key: ShellNavKey;
  label: string;
  icon: typeof LayoutDashboard;
  href: string;
}[] = [
  { key: "dashboard", label: "Dashboard", icon: LayoutDashboard, href: "/dashboard" },
  {
    key: "applications",
    label: "Applications",
    icon: FolderKanban,
    href: "/dashboard?view=applications",
  },
];

export function WorkspaceShell({
  activeNav,
  onSelectNav,
  userLabel = "Applicant",
  userEmail,
  assistantPanel,
  assistantSheetPanel,
  assistantOpen,
  onToggleAssistant,
  mobileAssistantOpen,
  onToggleMobileAssistant,
  children,
}: WorkspaceShellProps) {
  const [sidebarCollapsed, setSidebarCollapsed] = React.useState(false);
  const [mobileNavOpen, setMobileNavOpen] = React.useState(false);

  React.useEffect(() => {
    if (!mobileNavOpen && !mobileAssistantOpen) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        if (mobileAssistantOpen) onToggleMobileAssistant(false);
        else if (mobileNavOpen) setMobileNavOpen(false);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [mobileNavOpen, mobileAssistantOpen, onToggleMobileAssistant]);

  const initials = userLabel
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? "")
    .join("") || "U";

  function renderNavList(compact: boolean, closeDrawer?: () => void) {
    return (
      <nav aria-label="Workspace navigation" className="flex flex-col gap-1">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = activeNav === item.key;
          const sharedClasses = cn(
            "flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium ss-transition",
            compact && "justify-center px-2",
            isActive
              ? "bg-electric-tint text-electric font-semibold"
              : "text-ink-muted hover:bg-porcelain-recessed hover:text-ink",
          );

          return (
            <Link
              key={item.key}
              href={item.href}
              aria-current={isActive ? "page" : undefined}
              title={compact ? item.label : undefined}
              onClick={() => {
                onSelectNav?.(item.key);
                closeDrawer?.();
              }}
              className={sharedClasses}
            >
              <Icon className="size-4 shrink-0" aria-hidden="true" />
              {!compact ? <span>{item.label}</span> : null}
            </Link>
          );
        })}
      </nav>
    );
  }

  return (
    <div className="flex min-h-dvh w-full bg-background text-foreground lg:h-dvh lg:overflow-hidden">
      {/* Left Desktop Navigation Sidebar (stationary within viewport) */}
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
                submitsafe
                <span className="text-electric">.</span>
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
            {renderNavList(sidebarCollapsed)}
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
                    {userLabel}
                  </div>
                  {userEmail ? (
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

      {/* Main Content Area + Right Assistant Rail */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col lg:h-full lg:overflow-hidden">
        {/* Mobile / Tablet Header */}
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

          {assistantPanel || assistantSheetPanel ? (
            <button
              type="button"
              onClick={() => onToggleMobileAssistant(true)}
              aria-expanded={mobileAssistantOpen}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-electric-tint px-2.5 text-xs font-semibold text-electric"
            >
              <Sparkles className="size-3.5" aria-hidden="true" />
              Assistant
            </button>
          ) : null}
        </header>

        {/* Three-column viewport-constrained layout */}
        <div className="mx-auto flex min-h-0 w-full max-w-[1320px] flex-1 gap-6 px-4 py-5 sm:px-6 lg:overflow-hidden lg:px-7 lg:py-0">
          <main className="min-h-0 min-w-0 flex-1 lg:overflow-y-auto lg:py-6 lg:pr-1">
            {children}
          </main>

          {/* Desktop Right Contextual AI Assistant Rail (stationary, independent scroll) */}
          {assistantPanel ? (
            assistantOpen ? (
              <aside
                aria-label="AI Assistant panel"
                className="hidden h-full min-h-0 w-[320px] shrink-0 overflow-hidden py-6 xl:block"
              >
                {assistantPanel}
              </aside>
            ) : (
              <div className="hidden h-fit shrink-0 py-6 xl:block">
                <button
                  type="button"
                  onClick={() => onToggleAssistant(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-rule-strong bg-card px-3 py-2 text-xs font-semibold text-ink shadow-[var(--shadow-paper)] ss-transition hover:border-electric hover:text-electric"
                >
                  <Sparkles className="size-3.5 text-electric" aria-hidden="true" />
                  Open AI Assistant
                </button>
              </div>
            )
          ) : null}
        </div>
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
            aria-label="Navigation menu"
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
              {renderNavList(false, () => setMobileNavOpen(false))}
            </div>

            <div className="space-y-3 border-t border-rule pt-3">
              <div className="min-w-0">
                <div className="truncate text-xs font-semibold text-ink">
                  {userLabel}
                </div>
                {userEmail ? (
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

      {/* Mobile / Tablet Bottom Sheet Assistant */}
      {(assistantSheetPanel ?? assistantPanel) && mobileAssistantOpen ? (
        <div
          className="fixed inset-0 z-50 flex items-end bg-ink/50 backdrop-blur-[2px] xl:hidden"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) {
              onToggleMobileAssistant(false);
            }
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="AI Assistant bottom sheet"
            className="h-[80vh] w-full max-w-2xl mx-auto"
          >
            {assistantSheetPanel ?? assistantPanel}
          </div>
        </div>
      ) : null}
    </div>
  );
}
