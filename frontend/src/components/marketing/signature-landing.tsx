"use client";

import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  CheckCircle2,
  FileSearch,
  FileText,
  HelpCircle,
  Lock,
  Menu,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Upload,
  X,
} from "lucide-react";
import Link from "next/link";
import * as React from "react";
import { cn } from "cn";
import { BrandMark, StatusPill } from "@/components/design-system";

interface DemoIssue {
  id: "name" | "photo" | "blur";
  title: string;
  docLabel: string;
  severity: "critical" | "error" | "warning";
  detail: string;
  safeFixLabel: string;
  fixedNote: string;
  points: number;
}

const DEMO_ISSUES: readonly DemoIssue[] = [
  {
    id: "photo",
    title: "Passport photograph missing",
    docLabel: "Confirmed checklist slot",
    severity: "critical",
    detail:
      "Required photograph is not attached yet. Incomplete packets are often held before review starts.",
    safeFixLabel: "Simulate attaching photo",
    fixedNote: "Synthetic JPEG attached and passed format check.",
    points: 15,
  },
  {
    id: "name",
    title: "Name spelling variance",
    docLabel: "Draft form vs Identity proof",
    severity: "error",
    detail:
      'Application draft lists "Aarav Deshmukh" while Identity proof shows "Aarav Kumar Deshmukh".',
    safeFixLabel: "Simulate correcting draft form",
    fixedNote: "Editable draft form updated to match official ID (ID untouched).",
    points: 15,
  },
  {
    id: "blur",
    title: "Low-contrast certificate scan",
    docLabel: "lang_scan_blurry.png",
    severity: "warning",
    detail:
      "Uploaded PNG scan is hard to read. Replace with the original downloadable PDF report.",
    safeFixLabel: "Simulate uploading clear PDF",
    fixedNote: "Synthetic original PDF uploaded for clear inspection.",
    points: 8,
  },
];

const PROBLEMS = [
  {
    title: "Missing documents",
    desc: "Overlooked attachments quietly leave applications incomplete when portals close.",
    fix: "Confirmed checklists track every required slot before you hit submit.",
  },
  {
    title: "Inconsistent personal details",
    desc: "A missing middle name or swapped date format between forms and IDs delays verification.",
    fix: "Cross-document checks surface extracted differences side by side.",
  },
  {
    title: "Unclear requirements",
    desc: "Long PDFs mix mandatory rules with optional guidance and outdated notes.",
    fix: "Confirmed rules stay strictly separated from unverified starter guidance.",
  },
  {
    title: "Unsupported or unreadable files",
    desc: "Wrong formats, blurry photos, or expired certificates trigger last-minute scrambles.",
    fix: "File checks catch format, size, and legibility problems while you still have time.",
  },
] as const;

const HOW_IT_WORKS = [
  {
    step: "01",
    title: "Create an application",
    desc: "Pick a catalog type or custom guideline check to open your private workspace.",
  },
  {
    step: "02",
    title: "Confirm requirements",
    desc: "Review extracted guidelines and decide which rules apply before verification.",
  },
  {
    step: "03",
    title: "Upload and verify",
    desc: "Add PDFs or images privately and run deterministic readiness checks.",
  },
  {
    step: "04",
    title: "Resolve identified issues",
    desc: "Replace unreadable files or fix editable draft forms using clear guidance.",
  },
  {
    step: "05",
    title: "Revalidate before submit",
    desc: "Re-run checks after fixes so critical items only clear when verified.",
  },
] as const;

const NAV_LINKS = [
  { label: "How it works", href: "#how-it-works" },
  { label: "Features", href: "#workbench" },
  { label: "Checklist", href: "#checklist" },
  { label: "AI Assistant", href: "#assistant" },
  { label: "Privacy", href: "#privacy" },
] as const;

export function SignatureLanding() {
  const [mobileMenuOpen, setMobileMenuOpen] = React.useState(false);

  React.useEffect(() => {
    if (!mobileMenuOpen) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setMobileMenuOpen(false);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [mobileMenuOpen]);
  const [selectedIssueId, setSelectedIssueId] =
    React.useState<DemoIssue["id"]>("name");
  const [fixedIds, setFixedIds] = React.useState<string[]>([]);
  const [revalidated, setRevalidated] = React.useState(false);
  const [needsReval, setNeedsReval] = React.useState(false);
  const [workbenchTab, setWorkbenchTab] = React.useState<
    "compare" | "checklist"
  >("compare");

  const baseScore = 62;
  const fixedPoints = DEMO_ISSUES.filter((i) => fixedIds.includes(i.id)).reduce(
    (sum, i) => sum + i.points,
    0,
  );
  const displayedScore = revalidated
    ? Math.min(100, baseScore + fixedPoints)
    : baseScore;
  const openCount = revalidated
    ? DEMO_ISSUES.length - fixedIds.length
    : DEMO_ISSUES.length;
  const selectedIssue =
    DEMO_ISSUES.find((i) => i.id === selectedIssueId) ?? DEMO_ISSUES[0];

  function toggleSimulatedFix(id: DemoIssue["id"]) {
    setFixedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
    setNeedsReval(true);
    setRevalidated(false);
  }

  function handleSimulatedRevalidate() {
    setRevalidated(true);
    setNeedsReval(false);
  }

  function handleResetDemo() {
    setFixedIds([]);
    setRevalidated(false);
    setNeedsReval(false);
    setSelectedIssueId("name");
  }

  return (
    <div className="min-h-screen w-full bg-background text-foreground">
      {/* A. Navigation */}
      <header className="sticky top-0 z-40 border-b border-rule bg-porcelain/92 backdrop-blur-md">
        <div className="mx-auto flex h-16 w-full max-w-[1160px] items-center justify-between gap-4 px-5 sm:px-6 lg:px-8">
          <Link
            href="/"
            aria-label="SUBMITSAFE home"
            className="inline-flex items-center gap-2 text-[20px] font-bold tracking-[-0.04em] text-ink"
          >
            <BrandMark size="sm" showWordmark={false} />
            <span>
              submitsafe<span className="text-electric">.</span>
            </span>
          </Link>

          <nav
            aria-label="Primary navigation"
            className="hidden items-center gap-6 md:flex"
          >
            {NAV_LINKS.map((link) => (
              <a
                key={link.href}
                href={link.href}
                className="text-[13.5px] font-medium text-ink-muted ss-transition hover:text-ink"
              >
                {link.label}
              </a>
            ))}
          </nav>

          <div className="hidden items-center gap-2.5 md:flex">
            <Link
              href="/login"
              className="inline-flex h-9 items-center rounded-lg px-3 text-[13.5px] font-semibold text-ink-muted ss-transition hover:bg-porcelain-recessed hover:text-ink"
            >
              Sign in
            </Link>
            <Link
              href="/signup"
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-electric px-4 text-[13.5px] font-semibold text-white ss-transition hover:bg-electric-hover"
            >
              Get started
              <ArrowRight className="size-3.5" aria-hidden="true" />
            </Link>
          </div>

          <button
            type="button"
            onClick={() => setMobileMenuOpen(true)}
            aria-label="Open navigation menu"
            aria-expanded={mobileMenuOpen}
            className="grid size-9 place-items-center rounded-lg border border-rule-strong bg-card text-ink md:hidden"
          >
            <Menu className="size-4" aria-hidden="true" />
          </button>
        </div>
      </header>

      {/* Mobile Navigation Drawer */}
      {mobileMenuOpen ? (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-ink/50 backdrop-blur-[2px] md:hidden"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) {
              setMobileMenuOpen(false);
            }
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Mobile menu"
            className="flex h-full w-[280px] max-w-[85vw] flex-col justify-between border-l border-rule-strong bg-card p-5 shadow-[var(--shadow-sheet)]"
          >
            <div className="space-y-5">
              <div className="flex items-center justify-between border-b border-rule pb-3">
                <span className="text-[19px] font-bold tracking-[-0.04em] text-ink">
                  submitsafe<span className="text-electric">.</span>
                </span>
                <button
                  type="button"
                  onClick={() => setMobileMenuOpen(false)}
                  aria-label="Close navigation menu"
                  className="grid size-8 place-items-center rounded-lg border border-rule text-ink-muted"
                >
                  <X className="size-4" aria-hidden="true" />
                </button>
              </div>
              <nav className="flex flex-col gap-1">
                {NAV_LINKS.map((link) => (
                  <a
                    key={link.href}
                    href={link.href}
                    onClick={() => setMobileMenuOpen(false)}
                    className="rounded-lg px-3 py-2.5 text-sm font-medium text-ink-muted hover:bg-porcelain-recessed hover:text-ink"
                  >
                    {link.label}
                  </a>
                ))}
              </nav>
            </div>
            <div className="space-y-2 border-t border-rule pt-4">
              <Link
                href="/login"
                onClick={() => setMobileMenuOpen(false)}
                className="inline-flex h-10 w-full items-center justify-center rounded-lg border border-rule-strong bg-card text-sm font-semibold text-ink"
              >
                Sign in
              </Link>
              <Link
                href="/signup"
                onClick={() => setMobileMenuOpen(false)}
                className="inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-lg bg-electric text-sm font-semibold text-white"
              >
                Check my application
                <ArrowRight className="size-4" aria-hidden="true" />
              </Link>
            </div>
          </div>
        </div>
      ) : null}

      <main>
        {/* B. Hero Section */}
        <section className="mx-auto w-full max-w-[1160px] px-5 pt-14 pb-16 sm:px-6 sm:pt-20 lg:px-8 lg:pb-24">
          <div className="grid items-center gap-12 lg:grid-cols-[1.08fr_0.92fr] lg:gap-14">
            <div className="space-y-6">
              <StatusPill tone="neutral" className="border-rule-strong bg-card">
                Application Readiness Workspace
              </StatusPill>

              <h1 className="text-[44px] font-bold leading-[1.03] tracking-[-0.04em] text-ink sm:text-[58px] lg:text-[64px]">
                Small mistakes.{" "}
                <span className="block font-serif text-[1.08em] font-normal italic tracking-[-0.02em] text-electric">
                  Big consequences.
                </span>
              </h1>

              <p className="max-w-lg text-[16px] leading-relaxed text-ink-muted sm:text-[17px]">
                SUBMITSAFE helps students prepare, verify, and correct
                application documents before submission — surfacing missing
                files, expired certificates, and mismatched details in one calm
                workspace.
              </p>

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <Link
                  href="/signup"
                  className="inline-flex h-11 items-center gap-2 rounded-lg bg-electric px-5 text-sm font-semibold text-white ss-transition hover:bg-electric-hover"
                >
                  Check my application
                  <ArrowRight className="size-4" aria-hidden="true" />
                </Link>
                <a
                  href="#workbench"
                  className="inline-flex h-11 items-center rounded-lg border border-rule-strong bg-card px-5 text-sm font-semibold text-ink ss-transition hover:border-ink"
                >
                  Try interactive demo
                </a>
              </div>

              <p className="text-xs text-ink-subtle">
                Submit with confidence. Readiness reflects configured checklist
                checks — never a probability of acceptance.
              </p>
            </div>

            {/* Hero Interactive Synthetic Readiness Card */}
            <div className="rounded-2xl border border-rule-strong bg-card shadow-[var(--shadow-sheet)] overflow-hidden">
              <div className="flex items-start justify-between gap-3 border-b border-rule bg-porcelain-subtle px-5 py-4">
                <div>
                  <span className="font-mono text-[10px] uppercase tracking-[0.06em] text-ink-subtle">
                    Merit Scholarship Packet
                  </span>
                  <div className="mt-1 flex items-baseline gap-2.5">
                    <span className="text-3xl font-bold tracking-tight text-ink tabular-nums">
                      {displayedScore}
                      <span className="text-base font-medium text-ink-subtle">
                        /100
                      </span>
                    </span>
                    <StatusPill
                      tone={
                        needsReval
                          ? "warn"
                          : openCount === 0
                            ? "ok"
                            : "err"
                      }
                      showDot
                    >
                      {needsReval
                        ? "Stale — revalidate"
                        : openCount === 0
                          ? "Checks passed"
                          : `${openCount} open`}
                    </StatusPill>
                  </div>
                </div>
                <StatusPill tone="simulated">Simulated</StatusPill>
              </div>

              <div className="divide-y divide-rule">
                {DEMO_ISSUES.map((issue) => {
                  const isFixedAndVerified =
                    revalidated && fixedIds.includes(issue.id);
                  const isPendingFix =
                    !revalidated && fixedIds.includes(issue.id);
                  const isSelected = selectedIssueId === issue.id;

                  return (
                    <button
                      key={issue.id}
                      type="button"
                      onClick={() => setSelectedIssueId(issue.id)}
                      className={cn(
                        "flex w-full items-start justify-between gap-3 px-5 py-3.5 text-left ss-transition",
                        isSelected
                          ? "bg-electric-wash/70"
                          : "hover:bg-porcelain-subtle",
                      )}
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="text-sm font-semibold text-ink">
                          {issue.title}
                        </div>
                        <div className="font-mono text-[11px] text-ink-subtle">
                          {issue.docLabel}
                        </div>
                      </div>
                      <StatusPill
                        tone={
                          isFixedAndVerified
                            ? "ok"
                            : isPendingFix
                              ? "info"
                              : issue.severity === "warning"
                                ? "warn"
                                : "err"
                        }
                      >
                        {isFixedAndVerified
                          ? "Cleared"
                          : isPendingFix
                            ? "Revalidate"
                            : issue.severity}
                      </StatusPill>
                    </button>
                  );
                })}
              </div>

              <div className="border-t border-rule bg-porcelain-subtle px-5 py-3 text-xs text-ink-muted">
                Synthetic example only. Select any issue above or open the{" "}
                <a
                  href="#workbench"
                  className="font-semibold text-electric hover:underline"
                >
                  interactive workbench
                </a>
                .
              </div>
            </div>
          </div>
        </section>

        {/* C. Problem and Solution */}
        <section className="border-y border-rule bg-card">
          <div className="mx-auto w-full max-w-[1160px] px-5 py-16 sm:px-6 lg:px-8 lg:py-20">
            <div className="max-w-2xl space-y-3">
              <span className="font-mono text-[11px] uppercase tracking-[0.06em] text-electric">
                Why applications get held
              </span>
              <h2 className="text-3xl font-bold tracking-[-0.03em] text-ink sm:text-[38px]">
                Catch preventable mistakes{" "}
                <span className="font-serif text-[1.08em] font-normal italic text-electric">
                  before submission.
                </span>
              </h2>
              <p className="text-sm leading-relaxed text-ink-muted sm:text-[15px]">
                Students rarely miss deadlines because of effort — they lose
                time to unclear document rules and small mismatches scattered
                across PDFs.
              </p>
            </div>

            <div className="mt-10 grid gap-5 sm:grid-cols-2">
              {PROBLEMS.map((item) => (
                <article
                  key={item.title}
                  className="flex flex-col justify-between gap-4 rounded-xl border border-rule-strong bg-porcelain p-6"
                >
                  <div className="space-y-2">
                    <h3 className="text-base font-bold text-ink">
                      {item.title}
                    </h3>
                    <p className="text-sm leading-relaxed text-ink-muted">
                      {item.desc}
                    </p>
                  </div>
                  <div className="border-t border-rule pt-3.5 text-xs font-medium text-ink">
                    <span className="font-mono text-[10px] uppercase tracking-[0.05em] text-electric">
                      With SUBMITSAFE:{" "}
                    </span>
                    {item.fix}
                  </div>
                </article>
              ))}
            </div>
          </div>
        </section>

        {/* D. Interactive Verification Workbench */}
        <section
          id="workbench"
          className="mx-auto w-full max-w-[1160px] px-5 py-16 sm:px-6 lg:px-8 lg:py-24"
        >
          <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
            <div className="max-w-xl space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-[11px] uppercase tracking-[0.06em] text-electric">
                  Interactive workbench
                </span>
                <StatusPill tone="simulated">Synthetic demo</StatusPill>
              </div>
              <h2 className="text-3xl font-bold tracking-[-0.03em] text-ink sm:text-[38px]">
                See verification{" "}
                <span className="font-serif text-[1.08em] font-normal italic text-electric">
                  in action.
                </span>
              </h2>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleResetDemo}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-rule-strong bg-card px-3 text-xs font-semibold text-ink-muted hover:text-ink"
              >
                <RefreshCw className="size-3.5" aria-hidden="true" />
                Reset demo
              </button>
              <button
                type="button"
                disabled={!needsReval}
                onClick={handleSimulatedRevalidate}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-electric px-3.5 text-xs font-semibold text-white ss-transition hover:bg-electric-hover disabled:cursor-not-allowed disabled:opacity-45"
              >
                Revalidate (simulated)
              </button>
            </div>
          </div>

          <div className="mt-8 overflow-hidden rounded-2xl border border-rule-strong bg-card shadow-[var(--shadow-sheet)]">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-rule bg-ink px-5 py-3 text-xs text-porcelain">
              <div className="flex items-center gap-2">
                <FileSearch className="size-4 text-electric-tint" aria-hidden="true" />
                <span className="font-mono text-[11px]">
                  merit-scholarship-2026 / verification-workbench
                </span>
              </div>
              <div className="flex gap-1.5">
                <button
                  type="button"
                  onClick={() => setWorkbenchTab("compare")}
                  className={cn(
                    "rounded-md px-2.5 py-1 text-[11px] font-semibold",
                    workbenchTab === "compare"
                      ? "bg-electric text-white"
                      : "text-porcelain/75 hover:bg-white/10",
                  )}
                >
                  Evidence compare
                </button>
                <button
                  type="button"
                  onClick={() => setWorkbenchTab("checklist")}
                  className={cn(
                    "rounded-md px-2.5 py-1 text-[11px] font-semibold",
                    workbenchTab === "checklist"
                      ? "bg-electric text-white"
                      : "text-porcelain/75 hover:bg-white/10",
                  )}
                >
                  Checklist view
                </button>
              </div>
            </div>

            <div className="grid divide-y divide-rule lg:grid-cols-[310px_minmax(0,1fr)] lg:divide-x lg:divide-y-0">
              {/* Left queue */}
              <div className="divide-y divide-rule bg-porcelain-subtle">
                {DEMO_ISSUES.map((item) => {
                  const isFixed = fixedIds.includes(item.id);
                  const active = selectedIssueId === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setSelectedIssueId(item.id)}
                      className={cn(
                        "flex w-full flex-col gap-1.5 px-4 py-4 text-left ss-transition",
                        active ? "bg-electric-wash/80" : "hover:bg-porcelain",
                      )}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <StatusPill
                          tone={
                            isFixed && revalidated
                              ? "ok"
                              : isFixed
                                ? "info"
                                : item.severity === "warning"
                                  ? "warn"
                                  : "err"
                          }
                        >
                          {isFixed && revalidated
                            ? "Cleared"
                            : isFixed
                              ? "Fix staged"
                              : item.severity}
                        </StatusPill>
                        <span className="font-mono text-[10px] text-ink-subtle tabular-nums">
                          +{item.points} pts
                        </span>
                      </div>
                      <span className="text-sm font-semibold text-ink">
                        {item.title}
                      </span>
                      <span className="font-mono text-[11px] text-ink-subtle">
                        {item.docLabel}
                      </span>
                    </button>
                  );
                })}
              </div>

              {/* Right inspector */}
              <div className="space-y-5 p-5 sm:p-6">
                {workbenchTab === "compare" ? (
                  <>
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="space-y-1">
                        <h3 className="text-lg font-bold text-ink">
                          {selectedIssue.title}
                        </h3>
                        <p className="text-sm text-ink-muted">
                          {selectedIssue.detail}
                        </p>
                      </div>
                      <span className="font-mono text-sm font-bold text-electric tabular-nums">
                        Score: {displayedScore}/100
                      </span>
                    </div>

                    {selectedIssue.id === "name" ? (
                      <div className="grid gap-3 sm:grid-cols-2">
                        <div className="rounded-xl border border-rule-strong bg-porcelain p-4 space-y-2">
                          <span className="font-mono text-[10px] uppercase text-ink-subtle">
                            Identity proof (official)
                          </span>
                          <div className="rounded-lg border border-rule bg-card px-3 py-2 text-sm font-semibold text-ink">
                            Aarav Kumar Deshmukh
                          </div>
                        </div>
                        <div
                          className={cn(
                            "rounded-xl border p-4 space-y-2",
                            fixedIds.includes("name") && revalidated
                              ? "border-success-border bg-success-bg/50"
                              : "border-warning-border bg-warning-bg/50",
                          )}
                        >
                          <span className="font-mono text-[10px] uppercase text-ink-subtle">
                            Application draft form
                          </span>
                          <div className="rounded-lg border border-rule bg-card px-3 py-2 text-sm font-semibold text-ink">
                            {fixedIds.includes("name")
                              ? "Aarav Kumar Deshmukh"
                              : "Aarav Deshmukh"}
                          </div>
                        </div>
                      </div>
                    ) : (
                      <div className="rounded-xl border border-rule bg-porcelain p-4 text-xs leading-relaxed text-ink-muted">
                        <strong className="text-ink">Synthetic check: </strong>
                        {fixedIds.includes(selectedIssue.id)
                          ? selectedIssue.fixedNote
                          : selectedIssue.detail}
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-rule pt-4">
                      <button
                        type="button"
                        onClick={() => toggleSimulatedFix(selectedIssue.id)}
                        className={cn(
                          "inline-flex h-9 items-center gap-1.5 rounded-lg px-4 text-xs font-semibold ss-transition",
                          fixedIds.includes(selectedIssue.id)
                            ? "border border-rule-strong bg-card text-ink"
                            : "bg-electric text-white hover:bg-electric-hover",
                        )}
                      >
                        <Upload className="size-3.5" aria-hidden="true" />
                        {fixedIds.includes(selectedIssue.id)
                          ? "Undo simulated fix"
                          : selectedIssue.safeFixLabel}
                      </button>
                      <span className="text-[11px] text-ink-subtle">
                        Never alters official IDs or certificates.
                      </span>
                    </div>
                  </>
                ) : (
                  <div className="space-y-3">
                    {[
                      { name: "Identity proof", status: "Ready", tone: "ok" as const },
                      { name: "10th marksheet", status: "Ready", tone: "ok" as const },
                      {
                        name: "Passport photograph",
                        status:
                          fixedIds.includes("photo") && revalidated
                            ? "Ready"
                            : fixedIds.includes("photo")
                              ? "Revalidate"
                              : "Missing",
                        tone:
                          fixedIds.includes("photo") && revalidated
                            ? ("ok" as const)
                            : fixedIds.includes("photo")
                              ? ("info" as const)
                              : ("err" as const),
                      },
                      {
                        name: "Language certificate",
                        status:
                          fixedIds.includes("blur") && revalidated
                            ? "Ready"
                            : fixedIds.includes("blur")
                              ? "Revalidate"
                              : "Unreadable",
                        tone:
                          fixedIds.includes("blur") && revalidated
                            ? ("ok" as const)
                            : fixedIds.includes("blur")
                              ? ("info" as const)
                              : ("warn" as const),
                      },
                    ].map((row) => (
                      <div
                        key={row.name}
                        className="flex items-center justify-between rounded-xl border border-rule bg-porcelain px-4 py-3 text-sm"
                      >
                        <span className="font-semibold text-ink">{row.name}</span>
                        <StatusPill tone={row.tone} showDot>
                          {row.status}
                        </StatusPill>
                      </div>
                    ))}
                  </div>
                )}

                {needsReval ? (
                  <div className="flex items-center gap-2 rounded-lg border border-warning-border bg-warning-bg px-3.5 py-2.5 text-xs text-ink">
                    <AlertTriangle
                      className="size-4 shrink-0 text-warning"
                      aria-hidden="true"
                    />
                    <span>
                      Fix staged — click{" "}
                      <strong className="text-warning">
                        Revalidate (simulated)
                      </strong>{" "}
                      above to update the synthetic score.
                    </span>
                  </div>
                ) : null}
              </div>
            </div>
          </div>
        </section>

        {/* E. How It Works */}
        <section id="how-it-works" className="border-y border-rule bg-card">
          <div className="mx-auto w-full max-w-[1160px] px-5 py-16 sm:px-6 lg:px-8 lg:py-20">
            <div className="space-y-2">
              <span className="font-mono text-[11px] uppercase tracking-[0.06em] text-electric">
                How it works
              </span>
              <h2 className="text-3xl font-bold tracking-[-0.03em] text-ink sm:text-[38px]">
                Five calm steps to{" "}
                <span className="font-serif text-[1.08em] font-normal italic text-electric">
                  readiness.
                </span>
              </h2>
            </div>

            <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
              {HOW_IT_WORKS.map((item) => (
                <div
                  key={item.step}
                  className="space-y-2 rounded-xl border border-rule bg-porcelain p-5"
                >
                  <span className="font-serif text-3xl italic text-electric">
                    {item.step}
                  </span>
                  <h3 className="text-sm font-bold text-ink">{item.title}</h3>
                  <p className="text-xs leading-relaxed text-ink-muted">
                    {item.desc}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* F. Smart Document Checklist & G. AI Assistant */}
        <section className="mx-auto grid w-full max-w-[1160px] gap-10 px-5 py-16 sm:px-6 lg:grid-cols-2 lg:px-8 lg:py-24">
          {/* Smart Document Checklist */}
          <div id="checklist" className="space-y-5">
            <div className="space-y-2">
              <span className="font-mono text-[11px] uppercase tracking-[0.06em] text-electric">
                Checklist-first workspace
              </span>
              <h2 className="text-2xl font-bold tracking-[-0.025em] text-ink sm:text-3xl">
                Smart Document{" "}
                <span className="font-serif text-[1.08em] font-normal italic text-electric">
                  Checklist
                </span>
              </h2>
              <p className="text-sm leading-relaxed text-ink-muted">
                See what you need, why it is required, how to obtain it, and
                whether each item comes from confirmed rules or starter guidance.
              </p>
            </div>

            <div className="space-y-2.5 rounded-2xl border border-rule-strong bg-card p-5 shadow-[var(--shadow-paper)]">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rule bg-porcelain px-4 py-3">
                <div className="flex items-center gap-2.5">
                  <FileText className="size-4 text-ink-muted" aria-hidden="true" />
                  <span className="text-sm font-semibold text-ink">
                    Identity proof
                  </span>
                </div>
                <div className="flex gap-1.5">
                  <StatusPill tone="ok">Verified official</StatusPill>
                  <StatusPill tone="neutral">Required</StatusPill>
                </div>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-dashed border-warning-border bg-warning-bg/35 px-4 py-3">
                <div className="flex items-center gap-2.5">
                  <BookOpen className="size-4 text-warning" aria-hidden="true" />
                  <span className="text-sm font-semibold text-ink">
                    Income certificate
                  </span>
                </div>
                <StatusPill tone="warn" className="border-dashed">
                  starter_unverified
                </StatusPill>
              </div>
              <p className="pt-1 font-mono text-[10.5px] text-ink-subtle">
                Synthetic illustration · Starter guidance never counts as a
                confirmed mandatory rule.
              </p>
            </div>
          </div>

          {/* SUBMITSAFE AI Assistant */}
          <div id="assistant" className="space-y-5">
            <div className="space-y-2">
              <span className="font-mono text-[11px] uppercase tracking-[0.06em] text-electric">
                Contextual companion
              </span>
              <h2 className="text-2xl font-bold tracking-[-0.025em] text-ink sm:text-3xl">
                Grounded AI{" "}
                <span className="font-serif text-[1.08em] font-normal italic text-electric">
                  Assistant
                </span>
              </h2>
              <p className="text-sm leading-relaxed text-ink-muted">
                Responses separate confirmed facts, verified official guidance,
                unverified starter notes, AI suggestions, and gaps that cannot
                be verified.
              </p>
            </div>

            <div className="space-y-2.5 rounded-2xl border border-rule-strong bg-card p-5 shadow-[var(--shadow-paper)] text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-semibold text-ink">
                  <Sparkles className="size-3.5 text-electric" aria-hidden="true" />
                  Provenance layers
                </span>
                <StatusPill tone="neutral">Live rollout pending</StatusPill>
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                <div className="rounded-lg border border-success-border bg-success-bg/70 p-2.5 font-medium text-success">
                  <CheckCircle2 className="mr-1 inline size-3.5" aria-hidden="true" />
                  Confirmed facts
                </div>
                <div className="rounded-lg border border-success-border bg-card p-2.5 font-medium text-success">
                  <ShieldCheck className="mr-1 inline size-3.5" aria-hidden="true" />
                  Verified official guidance
                </div>
                <div className="rounded-lg border border-dashed border-warning-border bg-warning-bg/70 p-2.5 font-medium text-warning">
                  <BookOpen className="mr-1 inline size-3.5" aria-hidden="true" />
                  Unverified starter guidance
                </div>
                <div className="rounded-lg border border-electric-tint bg-electric-wash p-2.5 font-medium text-electric">
                  <Sparkles className="mr-1 inline size-3.5" aria-hidden="true" />
                  AI suggestions
                </div>
                <div className="sm:col-span-2 rounded-lg border border-rule-strong bg-porcelain-recessed p-2.5 font-medium text-ink-muted">
                  <HelpCircle className="mr-1 inline size-3.5" aria-hidden="true" />
                  Cannot verify (never guessed)
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* H. Smart Fix Center Contrast Band */}
        <section className="bg-ink text-porcelain">
          <div className="mx-auto w-full max-w-[1160px] px-5 py-16 sm:px-6 lg:px-8 lg:py-20">
            <div className="grid items-center gap-10 lg:grid-cols-[0.95fr_1.05fr]">
              <div className="space-y-4">
                <span className="font-mono text-[11px] uppercase tracking-[0.06em] text-electric-tint">
                  Smart Fix Center
                </span>
                <h2 className="text-3xl font-bold tracking-[-0.03em] sm:text-[38px]">
                  Fix the right thing —{" "}
                  <span className="font-serif text-[1.08em] font-normal italic text-electric-tint">
                    safely.
                  </span>
                </h2>
                <p className="text-sm leading-relaxed text-porcelain/78">
                  Every mismatch pairs side-by-side extracted evidence with safe
                  correction guidance. Critical findings stay open until a
                  replacement file and fresh revalidation confirm the fix.
                </p>
                <p className="rounded-lg border border-white/15 bg-white/5 px-4 py-3 text-xs leading-relaxed text-porcelain/85">
                  <strong>Document integrity rule:</strong> SUBMITSAFE never
                  suggests altering official identity records or certificates.
                </p>
              </div>

              <div className="rounded-2xl border border-white/15 bg-white/[0.04] p-5 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-[10.5px] uppercase tracking-[0.06em] text-electric-tint">
                    Synthetic mismatch example
                  </span>
                  <StatusPill tone="warn">Name variance</StatusPill>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="rounded-xl border border-white/12 bg-white/[0.04] p-4">
                    <div className="font-mono text-[10px] text-porcelain/60">
                      Identity proof
                    </div>
                    <div className="mt-1 text-sm font-semibold text-white">
                      Aarav Kumar Deshmukh
                    </div>
                  </div>
                  <div className="rounded-xl border border-amber-300/40 bg-amber-500/10 p-4">
                    <div className="font-mono text-[10px] text-amber-200">
                      Application draft form
                    </div>
                    <div className="mt-1 text-sm font-semibold text-white">
                      Aarav Deshmukh
                    </div>
                  </div>
                </div>
                <p className="text-xs text-porcelain/75">
                  Recommended step: update the editable draft form so your legal
                  name matches your official ID, then revalidate.
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* I. Privacy & Trust */}
        <section
          id="privacy"
          className="mx-auto w-full max-w-[1160px] px-5 py-16 sm:px-6 lg:px-8 lg:py-20"
        >
          <div className="grid gap-6 md:grid-cols-3">
            <div className="space-y-2">
              <span className="font-mono text-[11px] uppercase tracking-[0.06em] text-electric">
                Privacy &amp; trust
              </span>
              <h2 className="text-2xl font-bold tracking-[-0.025em] text-ink">
                Built with restrained, honest design.
              </h2>
            </div>
            <div className="space-y-2 rounded-xl border border-rule-strong bg-card p-5">
              <Lock className="size-4 text-electric" aria-hidden="true" />
              <h3 className="text-sm font-bold text-ink">
                Authenticated private access
              </h3>
              <p className="text-xs leading-relaxed text-ink-muted">
                Documents and reports use authenticated Supabase sessions and
                owner-scoped private storage paths where supported.
              </p>
            </div>
            <div className="space-y-2 rounded-xl border border-rule-strong bg-card p-5">
              <ShieldCheck className="size-4 text-electric" aria-hidden="true" />
              <h3 className="text-sm font-bold text-ink">
                Deterministic readiness checks
              </h3>
              <p className="text-xs leading-relaxed text-ink-muted">
                Scores reflect configured checklist rules only — SUBMITSAFE does
                not predict or guarantee official application acceptance.
              </p>
            </div>
          </div>
        </section>

        {/* J. Final CTA */}
        <section className="border-t border-rule bg-card">
          <div className="mx-auto flex w-full max-w-[1160px] flex-col items-start justify-between gap-6 px-5 py-14 sm:flex-row sm:items-center sm:px-6 lg:px-8">
            <div className="space-y-1.5">
              <h2 className="text-2xl font-bold tracking-[-0.03em] text-ink sm:text-3xl">
                Ready to check your{" "}
                <span className="font-serif text-[1.08em] font-normal italic text-electric">
                  application?
                </span>
              </h2>
              <p className="text-sm text-ink-muted">
                Create an account to build your first Smart Document Checklist.
              </p>
            </div>
            <div className="flex flex-wrap gap-2.5">
              <Link
                href="/login"
                className="inline-flex h-10 items-center rounded-lg border border-rule-strong bg-card px-4 text-sm font-semibold text-ink hover:border-ink"
              >
                Sign in
              </Link>
              <Link
                href="/signup"
                className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-electric px-5 text-sm font-semibold text-white hover:bg-electric-hover"
              >
                Check my application
                <ArrowRight className="size-4" aria-hidden="true" />
              </Link>
            </div>
          </div>
        </section>
      </main>

      {/* Minimal Footer */}
      <footer className="border-t border-rule bg-porcelain">
        <div className="mx-auto flex w-full max-w-[1160px] flex-wrap items-center justify-between gap-3 px-5 py-6 text-xs text-ink-subtle sm:px-6 lg:px-8">
          <span className="font-bold tracking-[-0.03em] text-ink">
            submitsafe<span className="text-electric">.</span>{" "}
            <span className="font-normal text-ink-subtle">
              — Submit with confidence.
            </span>
          </span>
          <span>
            Interactive demos on this page use synthetic documents only.
          </span>
        </div>
      </footer>
    </div>
  );
}
