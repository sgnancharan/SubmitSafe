"use client";

import {
  Files,
  FolderKanban,
  LayoutDashboard,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
  Sparkles,
  X,
} from "lucide-react";
import Link from "next/link";
import * as React from "react";
import { cn } from "cn";
import { SignOutButton } from "@/components/dashboard/sign-out-button";
import { BrandMark } from "@/components/design-system";

export type ShellNavKey = "dashboard" | "applications" | "documents" | "settings";

interface WorkspaceShellProps {
  activeNav: ShellNavKey;
  onSelectNav: (key: ShellNavKey) => void;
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
  href?: string;
}[] = [
  { key: "dashboard", label: "Dashboard", icon: LayoutDashboard, href: "/dashboard" },
  { key: "applications", label: "Applications", icon: FolderKanban },
  { key: "documents", label: "Documents", icon: Files },
  { key: "settings", label: "Settings", icon: Settings },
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

          if (item.href && item.key === "dashboard") {
            return (
              <Link
                key={item.key}
                href={item.href}
                onClick={closeDrawer}
                title={compact ? item.label : undefined}
                className={sharedClasses}
              >
                <Icon className="size-4 shrink-0" aria-hidden="true" />
                {!compact ? <span>{item.label}</span> : null}
              </Link>
            );
          }

          return (
            <button
              key={item.key}
              type="button"
              aria-current={isActive ? "page" : undefined}
              title={compact ? item.label : undefined}
              onClick={() => {
                onSelectNav(item.key);
                closeDrawer?.();
              }}
              className={cn(sharedClasses, "w-full text-left")}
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
    <div className="flex min-h-screen w-full bg-background text-foreground">
      {/* Left Desktop Navigation Sidebar */}
      <aside
        className={cn(
          "sticky top-0 hidden h-screen shrink-0 flex-col border-r border-rule bg-card transition-[width] duration-200 ease-[var(--ease-porcelain)] lg:flex",
          sidebarCollapsed ? "w-[72px]" : "w-[228px]",
        )}
      >
        <div
          className={cn(
            "flex h-16 items-center border-b border-rule px-4",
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

        <div className="flex flex-1 flex-col justify-between p-3">
          <div className="space-y-3">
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

          <div className="space-y-2 border-t border-rule pt-3">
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
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Mobile / Tablet Header */}
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-3 border-b border-rule bg-card/95 px-4 backdrop-blur-sm lg:hidden">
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

        {/* Three-column interior layout */}
        <div className="mx-auto flex w-full max-w-[1280px] flex-1 gap-6 px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
          <main className="min-w-0 flex-1">{children}</main>

          {/* Desktop Right Contextual AI Assistant Rail */}
          {assistantPanel ? (
            assistantOpen ? (
              <aside
                aria-label="AI Assistant panel"
                className="sticky top-8 hidden h-[calc(100vh-4rem)] w-[310px] shrink-0 xl:block"
              >
                {assistantPanel}
              </aside>
            ) : (
              <div className="sticky top-8 hidden h-fit shrink-0 xl:block">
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
