"use client";

import { ArrowRight, Check, Menu, Search, Sparkles, X } from "lucide-react";
import Link from "next/link";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ApplicationSummaryCard } from "./application-card";
import {
  AssistantPromptChips,
  AssistantReplyMessage,
  AssistantStatusNotice,
  AssistantUserMessage,
} from "./assistant-message";
import { BrandMark } from "./brand-mark";
import { type ChecklistRowItem, DocumentChecklistRow } from "./checklist-row";
import { DocumentDiffComparison } from "./document-diff";
import { PorcelainDialog, PorcelainDrawer } from "./overlay-primitives";
import {
  LinearProgress,
  SegmentedRuleBar,
  WorkflowStepRail,
} from "./progress-indicators";
import { ReadinessScorePanel } from "./readiness-score";
import {
  CardSkeleton,
  ChecklistRowSkeleton,
  EmptyStatePanel,
  ErrorStateBanner,
} from "./state-primitives";
import {
  type ChecklistItemStatus,
  ChecklistStatusPill,
  RequirementConfirmationPill,
  StatusPill,
} from "./status-pill";
import {
  CORE_PALETTE_TOKENS,
  MOTION_TOKENS,
  RADIUS_TOKENS,
  SEMANTIC_STATUS_TOKENS,
  SPACING_TOKENS,
  SURFACE_AND_RULE_TOKENS,
} from "./tokens";
import { UploadDropzone } from "./upload-dropzone";

const NAV_ITEMS = [
  { href: "#foundations", label: "Foundations" },
  { href: "#controls", label: "Controls" },
  { href: "#checklist", label: "Checklist" },
  { href: "#verification", label: "Verification" },
  { href: "#states", label: "States" },
  { href: "#assistant", label: "Assistant" },
] as const;

const SAMPLE_CHECKLIST_ITEMS: readonly ChecklistRowItem[] = [
  {
    id: "chk-transcript",
    title: "Academic Transcript",
    category: "Academic Record",
    requirementLevel: "required",
    confirmationStatus: "confirmed",
    status: "ready",
    filename: "transcript_sem1-6.pdf",
    fileSpec: "PDF · 1.4 MB",
    whyRequired: "Verifies enrollment history, completed credits, and cumulative GPA.",
    howToObtain: "Download the digitally signed copy from your university registrar portal.",
    issuingAuthority: "University Registrar (Synthetic)",
    sourceLabel: "Official guideline verified",
    sourceVerified: true,
    validityNote: "Issued within current academic year",
  },
  {
    id: "chk-income",
    title: "Family Income Certificate",
    category: "Financial Eligibility",
    requirementLevel: "required",
    confirmationStatus: "confirmed",
    status: "needs_correction",
    filename: "income_cert_2025.jpg",
    fileSpec: "JPG · 4.8 MB",
    whyRequired: "Establishes household income eligibility under scholarship criteria.",
    howToObtain: "Request a renewed official certificate from your local revenue office.",
    issuingAuthority: "District Revenue Office (Synthetic)",
    sourceLabel: null,
    sourceVerified: false,
    validityNote: "Expires 31 Mar 2026 (before closing date 31 Jan 2027)",
    defaultExpanded: true,
  },
  {
    id: "chk-lor",
    title: "Faculty Recommendation Letter",
    category: "Academic Endorsement",
    requirementLevel: "required",
    confirmationStatus: "confirmed",
    status: "not_uploaded",
    whyRequired: "Confirms academic readiness from a supervising faculty member.",
    howToObtain: "Ask your referee for a signed PDF on official department letterhead.",
    issuingAuthority: "Department Faculty",
    sourceLabel: null,
    sourceVerified: false,
    validityNote: "PDF required · Max 15 MiB for AI extraction",
  },
  {
    id: "chk-id",
    title: "National ID Copy (Front & Back)",
    category: "Identity Proof",
    requirementLevel: "required",
    confirmationStatus: "confirmed",
    status: "uploaded",
    filename: "id_card_front_back.pdf",
    fileSpec: "PDF · 1.1 MB",
    whyRequired: "Confirms legal full name and date of birth across the packet.",
    howToObtain: "Scan both sides clearly into one unlocked PDF file.",
    issuingAuthority: "Civil Registry (Synthetic)",
    sourceLabel: "Official guideline verified",
    sourceVerified: true,
  },
  {
    id: "chk-residency",
    title: "Hostel / Residency Proof",
    category: "Supporting Proof",
    requirementLevel: "conditional",
    confirmationStatus: "proposed",
    status: "processing",
    filename: "residency_letter.pdf",
    fileSpec: "PDF · 620 KB",
    whyRequired: "May apply if claiming off-campus housing stipend.",
    howToObtain: "Request confirmation letter from campus housing office.",
    sourceLabel: null,
    sourceVerified: false,
  },
  {
    id: "chk-language",
    title: "Language Certificate Scan",
    category: "Eligibility Proof",
    requirementLevel: "optional",
    confirmationStatus: "confirmed",
    status: "unable_to_verify",
    filename: "english_scan_blurry.png",
    fileSpec: "PNG · 2.2 MB",
    whyRequired: "Optional supporting proof if prior degree was not taught in English.",
    howToObtain: "Upload the crisp official e-report PDF instead of a photographed screen.",
    sourceLabel: null,
    sourceVerified: false,
  },
];

const ALL_STATUSES: readonly ChecklistItemStatus[] = [
  "not_uploaded",
  "uploaded",
  "processing",
  "needs_correction",
  "ready",
  "unable_to_verify",
];

function SectionHeader({
  kicker,
  title,
  serifAccent,
  description,
}: {
  kicker: string;
  title: string;
  serifAccent: string;
  description: string;
}) {
  return (
    <div className="mb-8 grid gap-4 border-b border-rule pb-6 lg:grid-cols-[1.15fr_0.85fr] lg:items-end">
      <div>
        <div className="mb-2 font-mono text-[11px] uppercase tracking-[0.08em] text-electric">
          {kicker}
        </div>
        <h2 className="text-2xl font-bold tracking-tight text-ink sm:text-3xl">
          {title}{" "}
          <span className="font-serif text-[1.12em] font-normal italic text-electric">
            {serifAccent}
          </span>
        </h2>
      </div>
      <p className="max-w-xl text-sm leading-relaxed text-ink-muted">
        {description}
      </p>
    </div>
  );
}

export function DesignSystemShowcase() {
  const [mobileMenuOpen, setMobileMenuOpen] = React.useState(false);
  const [dialogOpen, setDialogOpen] = React.useState(false);
  const [drawerOpen, setDrawerOpen] = React.useState(false);
  const [assistantState, setAssistantState] = React.useState<
    "sample" | "loading" | "error" | "backend_unavailable"
  >("sample");
  const [searchQuery, setSearchQuery] = React.useState("");
  const [appFilter, setAppFilter] = React.useState("all");
  const [ackChecked, setAckChecked] = React.useState(true);
  const [toastNote, setToastNote] = React.useState<string | null>(null);

  const filteredChecklist = SAMPLE_CHECKLIST_ITEMS.filter((item) => {
    const q = searchQuery.trim().toLowerCase();
    const matchesSearch =
      !q ||
      item.title.toLowerCase().includes(q) ||
      item.category.toLowerCase().includes(q);
    const matchesLevel =
      appFilter === "all" || item.requirementLevel === appFilter;
    return matchesSearch && matchesLevel;
  });

  function notify(msg: string) {
    setToastNote(msg);
  }

  return (
    <div className="min-h-screen bg-background text-foreground">
      {/* Sticky Minimal Header */}
      <header className="sticky top-0 z-40 border-b border-rule bg-background/95 backdrop-blur-sm">
        <div className="mx-auto flex h-16 w-full max-w-[1220px] items-center justify-between gap-4 px-4 sm:px-7">
          <div className="flex min-w-0 items-center gap-3">
            <Link href="/" prefetch={false} className="shrink-0" aria-label="SUBMITSAFE home">
              <BrandMark size="sm" />
            </Link>
            <StatusPill tone="info" className="hidden sm:inline-flex">
              Design System
            </StatusPill>
          </div>

          <nav
            aria-label="Design system sections"
            className="hidden items-center gap-5 lg:flex"
          >
            {NAV_ITEMS.map((item) => (
              <a
                key={item.href}
                href={item.href}
                className="text-[13px] font-medium text-ink-muted ss-transition hover:text-ink"
              >
                {item.label}
              </a>
            ))}
          </nav>

          <div className="flex shrink-0 items-center gap-2">
            <StatusPill tone="simulated" className="hidden md:inline-flex">
              Synthetic preview
            </StatusPill>
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              className="hidden h-8 items-center gap-1.5 rounded-lg bg-electric px-3 text-xs font-semibold text-white ss-transition hover:bg-electric-hover sm:inline-flex"
            >
              <Sparkles className="size-3.5" aria-hidden="true" />
              Assistant Drawer
            </button>
            <button
              type="button"
              onClick={() => setMobileMenuOpen((prev) => !prev)}
              aria-expanded={mobileMenuOpen}
              aria-label={mobileMenuOpen ? "Close menu" : "Open menu"}
              className="grid size-9 place-items-center rounded-lg border border-rule-strong bg-card text-ink lg:hidden"
            >
              {mobileMenuOpen ? (
                <X className="size-4" aria-hidden="true" />
              ) : (
                <Menu className="size-4" aria-hidden="true" />
              )}
            </button>
          </div>
        </div>

        {mobileMenuOpen ? (
          <div className="border-t border-rule bg-card px-4 py-4 sm:px-7 lg:hidden">
            <nav
              aria-label="Mobile section navigation"
              className="flex flex-col gap-3"
            >
              {NAV_ITEMS.map((item) => (
                <a
                  key={item.href}
                  href={item.href}
                  onClick={() => setMobileMenuOpen(false)}
                  className="text-sm font-medium text-ink-muted hover:text-ink"
                >
                  {item.label}
                </a>
              ))}
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  setDrawerOpen(true);
                }}
                className="mt-1 inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-lg bg-electric px-3 text-xs font-semibold text-white"
              >
                <Sparkles className="size-3.5" aria-hidden="true" />
                Open Assistant Drawer
              </button>
            </nav>
          </div>
        ) : null}
      </header>

      <main className="mx-auto flex w-full max-w-[1220px] flex-col gap-16 px-4 py-12 sm:px-7 sm:py-16">
        {/* Intro Hero */}
        <section className="space-y-6 border-b border-rule pb-12">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="inline-flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.08em] text-electric">
              <span className="size-1.5 rounded-full bg-electric" aria-hidden="true" />
              Phase 02A · 1B Electric Porcelain
            </span>
            <StatusPill tone="simulated">
              Synthetic data · No live API calls
            </StatusPill>
          </div>

          <div className="grid gap-8 lg:grid-cols-[1.25fr_0.75fr] lg:items-end">
            <div className="space-y-4">
              <h1 className="text-4xl font-bold leading-[1.03] tracking-[-0.04em] text-ink sm:text-5xl lg:text-6xl">
                SUBMITSAFE{" "}
                <span className="block font-serif text-[1.12em] font-normal italic tracking-[-0.015em] text-electric">
                  Design System.
                </span>
              </h1>
              <p className="max-w-2xl text-base leading-relaxed text-ink-muted">
                Reusable Electric Porcelain tokens, typography, accessible
                primitives, Smart Document Checklist patterns, verification
                evidence surfaces, and contextual AI Assistant states built on
                Next.js 16 and Tailwind CSS v4.
              </p>
            </div>

            <div className="rounded-xl border border-rule-strong bg-card p-5 shadow-[var(--shadow-paper)]">
              <div className="mb-3 font-mono text-[11px] uppercase tracking-[0.06em] text-ink-subtle">
                System guardrails
              </div>
              <ul className="space-y-2 text-xs leading-relaxed text-ink-muted">
                <li className="flex gap-2">
                  <Check className="mt-0.5 size-3.5 shrink-0 text-success" aria-hidden="true" />
                  <span>Porcelain dominant (#FAF9F6), Electric Blue purposeful (#283DF5).</span>
                </li>
                <li className="flex gap-2">
                  <Check className="mt-0.5 size-3.5 shrink-0 text-success" aria-hidden="true" />
                  <span>Zero Burnt Clay, zero fake approval odds, zero backend edits.</span>
                </li>
                <li className="flex gap-2">
                  <Check className="mt-0.5 size-3.5 shrink-0 text-success" aria-hidden="true" />
                  <span>Keyboard-navigable overlays, visible focus halos &amp; reduced motion.</span>
                </li>
              </ul>
            </div>
          </div>

          {toastNote ? (
            <div
              role="status"
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-electric-tint bg-electric-wash px-4 py-2.5 text-xs font-medium text-ink"
            >
              <span>{toastNote}</span>
              <button
                type="button"
                onClick={() => setToastNote(null)}
                className="font-mono text-[11px] text-electric hover:underline"
              >
                Dismiss
              </button>
            </div>
          ) : null}
        </section>

        {/* 01 — Foundations */}
        <section id="foundations" className="scroll-mt-24 space-y-10">
          <SectionHeader
            kicker="01 · Foundations"
            title="Colour, typography &"
            serifAccent="rhythm."
            description="Every surface, ink tone, border, radius, and semantic status token meets accessible contrast ratios on both Porcelain (#FAF9F6) and Document White (#FFFFFF)."
          />

          {/* Core 5 Tokens */}
          <div className="space-y-3">
            <h3 className="font-mono text-xs uppercase tracking-[0.06em] text-ink-subtle">
              Approved Core Palette (1B Electric Porcelain)
            </h3>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
              {CORE_PALETTE_TOKENS.map((tok) => (
                <div
                  key={tok.hex}
                  className="overflow-hidden rounded-xl border border-rule-strong bg-card"
                >
                  <div
                    className="flex h-20 items-end p-3 font-mono text-xs font-medium"
                    style={{ backgroundColor: tok.hex, color: tok.textHex }}
                  >
                    {tok.hex}
                  </div>
                  <div className="space-y-1 p-3.5">
                    <div className="text-sm font-bold text-ink">{tok.name}</div>
                    <div className="font-mono text-[11px] text-ink-subtle">
                      {tok.variable}
                    </div>
                    <p className="text-xs text-ink-muted">{tok.role}</p>
                    <p className="font-mono text-[10px] text-success">
                      {tok.contrastNote}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Supporting Surfaces & Semantic Statuses */}
          <div className="grid gap-6 lg:grid-cols-2">
            <div className="space-y-3">
              <h3 className="font-mono text-xs uppercase tracking-[0.06em] text-ink-subtle">
                Supporting Surfaces &amp; Rules
              </h3>
              <div className="overflow-hidden rounded-xl border border-rule bg-card">
                {SURFACE_AND_RULE_TOKENS.map((tok) => (
                  <div
                    key={tok.hex}
                    className="flex items-center justify-between gap-3 border-b border-rule px-4 py-3 last:border-b-0"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <span
                        className="size-8 shrink-0 rounded-md border border-rule-strong"
                        style={{ backgroundColor: tok.hex }}
                      />
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-ink">
                          {tok.name}
                        </div>
                        <div className="text-xs text-ink-muted">{tok.role}</div>
                      </div>
                    </div>
                    <span className="shrink-0 font-mono text-xs text-ink-subtle">
                      {tok.hex}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <div className="space-y-3">
              <h3 className="font-mono text-xs uppercase tracking-[0.06em] text-ink-subtle">
                Semantic Validation Palette
              </h3>
              <div className="grid gap-3">
                {SEMANTIC_STATUS_TOKENS.map((st) => (
                  <div
                    key={st.name}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3"
                    style={{
                      backgroundColor: st.bg,
                      borderColor: st.border,
                    }}
                  >
                    <div className="space-y-0.5">
                      <div
                        className="text-sm font-bold"
                        style={{ color: st.fg }}
                      >
                        {st.name}
                      </div>
                      <p className="text-xs text-ink">{st.usage}</p>
                    </div>
                    <div className="text-right font-mono text-[11px]" style={{ color: st.fg }}>
                      <div>{st.fg}</div>
                      <div>AA {st.contrast}</div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Typography Specimens */}
          <div className="grid gap-4 rounded-xl border border-rule-strong bg-card p-5 sm:p-7 lg:grid-cols-3">
            <div className="space-y-2 border-b border-rule pb-5 lg:border-b-0 lg:border-r lg:pb-0 lg:pr-6">
              <span className="font-mono text-[11px] uppercase tracking-[0.06em] text-electric">
                Editorial Display · Instrument Serif
              </span>
              <p className="font-serif text-4xl italic leading-[1.06] text-ink">
                Small mistakes. Big consequences.
              </p>
              <p className="text-xs text-ink-muted">
                Used sparingly for hero accents, section emphasis, and step
                numerals.
              </p>
            </div>
            <div className="space-y-2 border-b border-rule pb-5 lg:border-b-0 lg:border-r lg:pb-0 lg:pr-6">
              <span className="font-mono text-[11px] uppercase tracking-[0.06em] text-electric">
                Interface &amp; Body · Plus Jakarta Sans
              </span>
              <p className="text-lg font-bold tracking-tight text-ink">
                Application Readiness Workspace
              </p>
              <p className="text-sm leading-relaxed text-ink-muted">
                Clear hierarchy, comfortable line length, and crisp readability
                from 320px phones to 1440px desktops.
              </p>
            </div>
            <div className="space-y-2">
              <span className="font-mono text-[11px] uppercase tracking-[0.06em] text-electric">
                Technical Values · IBM Plex Mono
              </span>
              <p className="font-mono text-sm font-medium text-ink">
                UNV-2022-0418 · PDF/A · 1.4 MB
              </p>
              <p className="font-mono text-xs text-ink-muted">
                Valid until: 2027-03-31 · Slot 05
              </p>
              <p className="text-xs text-ink-muted">
                Reserved for file names, specs, rule codes, and dates.
              </p>
            </div>
          </div>

          {/* Spacing, Radii & Motion */}
          <div className="grid gap-6 lg:grid-cols-3">
            <div className="rounded-xl border border-rule bg-card p-5">
              <h3 className="mb-3 font-mono text-xs uppercase tracking-[0.06em] text-ink-subtle">
                Spacing Scale
              </h3>
              <div className="space-y-2.5">
                {SPACING_TOKENS.map((s) => (
                  <div key={s.token} className="flex items-center gap-3 text-xs">
                    <span className="w-10 font-mono text-ink-subtle">{s.px}</span>
                    <span
                      className="h-2.5 rounded-sm bg-electric-tint"
                      style={{ width: s.px }}
                    />
                    <span className="text-ink-muted">{s.use}</span>
                  </div>
                ))}
              </div>
            </div>

            <div className="rounded-xl border border-rule bg-card p-5">
              <h3 className="mb-3 font-mono text-xs uppercase tracking-[0.06em] text-ink-subtle">
                Border Radii &amp; Shadows
              </h3>
              <div className="space-y-3">
                {RADIUS_TOKENS.map((r) => (
                  <div key={r.name} className="flex items-center gap-3 text-xs">
                    <span
                      className="size-7 shrink-0 border border-rule-strong bg-porcelain"
                      style={{ borderRadius: r.value }}
                    />
                    <span className="font-mono font-medium text-ink">
                      {r.name} ({r.value})
                    </span>
                    <span className="text-ink-muted">{r.use}</span>
                  </div>
                ))}
              </div>
            </div>

            <div className="rounded-xl border border-rule bg-card p-5">
              <h3 className="mb-3 font-mono text-xs uppercase tracking-[0.06em] text-ink-subtle">
                Motion Tokens
              </h3>
              <div className="space-y-3 text-xs">
                {MOTION_TOKENS.map((m) => (
                  <div
                    key={m.name}
                    className="space-y-1 border-b border-rule pb-2.5 last:border-b-0 last:pb-0"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-mono font-semibold text-ink">
                        --duration-{m.name}
                      </span>
                      <span className="font-mono text-electric">{m.value}</span>
                    </div>
                    <p className="text-ink-muted">{m.use}</p>
                  </div>
                ))}
                <p className="font-mono text-[10px] text-ink-subtle">
                  All motion respects prefers-reduced-motion: reduce.
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* 02 — Controls & Inputs */}
        <section id="controls" className="scroll-mt-24 space-y-8">
          <SectionHeader
            kicker="02 · Controls & Inputs"
            title="Buttons, forms &"
            serifAccent="focus states."
            description="Tab through these interactive controls to inspect Electric Blue focus rings, crisp borders, and disabled/error states."
          />

          <div className="grid gap-6 lg:grid-cols-2">
            {/* Buttons */}
            <div className="space-y-5 rounded-xl border border-rule-strong bg-card p-6">
              <div className="space-y-1">
                <h3 className="text-sm font-bold text-ink">Buttons &amp; Actions</h3>
                <p className="text-xs text-ink-muted">
                  Primary Electric Blue reserved for the single key action per region.
                </p>
              </div>
              <div className="flex flex-wrap gap-2.5">
                <Button size="lg" onClick={() => notify("Primary CTA clicked (preview).")}>
                  Check my application
                  <ArrowRight className="size-4" aria-hidden="true" />
                </Button>
                <Button variant="outline" size="lg">
                  Secondary outline
                </Button>
                <Button variant="secondary" size="lg">
                  Recessed secondary
                </Button>
                <button
                  type="button"
                  onClick={() => setDialogOpen(true)}
                  className="inline-flex h-9 items-center justify-center rounded-lg bg-ink px-4 text-sm font-medium text-porcelain ss-transition hover:bg-ink-soft"
                >
                  Open dialog
                </button>
                <Button variant="ghost">Ghost</Button>
                <Button variant="destructive">Delete document</Button>
                <Button disabled>Disabled</Button>
              </div>

              <div className="space-y-2 border-t border-rule pt-4">
                <span className="font-mono text-[11px] uppercase tracking-[0.06em] text-ink-subtle">
                  Status Pills (All 6 Checklist States)
                </span>
                <div className="flex flex-wrap gap-2">
                  {ALL_STATUSES.map((s) => (
                    <ChecklistStatusPill key={s} status={s} />
                  ))}
                  <RequirementConfirmationPill status="confirmed" />
                  <RequirementConfirmationPill status="proposed" />
                  <RequirementConfirmationPill status="rejected" />
                </div>
              </div>
            </div>

            {/* Form Controls */}
            <div className="space-y-4 rounded-xl border border-rule-strong bg-card p-6">
              <div className="space-y-1">
                <h3 className="text-sm font-bold text-ink">
                  Inputs &amp; Selection Controls
                </h3>
                <p className="text-xs text-ink-muted">
                  High-contrast borders (#CFCBC0) with Electric Blue focus halos.
                </p>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="ds-app-title">Application title</Label>
                <Input
                  id="ds-app-title"
                  defaultValue="Merit Scholarship 2026"
                  className="h-10 bg-card"
                />
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="ds-app-type">Application type</Label>
                  <select
                    id="ds-app-type"
                    value={appFilter}
                    onChange={(e) => setAppFilter(e.target.value)}
                    className="h-10 w-full rounded-lg border border-input bg-card px-3 text-sm text-ink outline-none focus-visible:border-electric focus-visible:ring-3 focus-visible:ring-electric-tint"
                  >
                    <option value="all">All requirement levels</option>
                    <option value="required">Required only</option>
                    <option value="conditional">Conditional only</option>
                    <option value="optional">Optional only</option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="ds-invalid">Invalid field example</Label>
                  <Input
                    id="ds-invalid"
                    aria-invalid="true"
                    defaultValue="invalid-date"
                    className="h-10 bg-error-bg text-ink"
                  />
                </div>
              </div>

              <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-rule bg-porcelain px-3 py-2.5 text-xs leading-relaxed text-ink">
                <input
                  type="checkbox"
                  checked={ackChecked}
                  onChange={(e) => setAckChecked(e.target.checked)}
                  className="mt-0.5 size-4 accent-[#283DF5]"
                />
                <span>
                  I understand extracted requirements remain drafts until I
                  confirm them explicitly.
                </span>
              </label>
            </div>
          </div>
        </section>

        {/* 03 — Application Cards, Upload & Checklist */}
        <section id="checklist" className="scroll-mt-24 space-y-8">
          <SectionHeader
            kicker="03 · Core Product Patterns"
            title="Cards, upload &"
            serifAccent="smart checklist."
            description="The Smart Document Checklist is the primary student experience — clear guidance, verified vs unverified source badges, and per-slot actions."
          />

          {/* Application Cards */}
          <div className="grid gap-4 md:grid-cols-2">
            <ApplicationSummaryCard
              title="Merit Scholarship 2026"
              category="National Scholarship · Synthetic"
              statusLabel="Needs attention"
              statusTone="err"
              completedDocs={4}
              totalDocs={5}
              openIssues={3}
              updatedLabel="Updated today"
              onAction={() => notify("Opened Merit Scholarship preview.")}
            />
            <ApplicationSummaryCard
              title="Graduate Admissions 2027"
              category="University Application · Synthetic"
              statusLabel="Ready to submit"
              statusTone="ok"
              completedDocs={5}
              totalDocs={5}
              openIssues={0}
              updatedLabel="Verified (sim.)"
              actionLabel="View report"
              onAction={() => notify("Opened Graduate Admissions preview.")}
            />
          </div>

          {/* Workflow & Progress */}
          <div className="space-y-6 rounded-xl border border-rule-strong bg-card p-6">
            <div className="grid gap-6 lg:grid-cols-2">
              <LinearProgress
                value={4}
                max={6}
                label="Checklist completion (4 / 6 attached)"
                tone="electric"
              />
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-ink">
                    Segmented rule check indicator
                  </span>
                  <span className="font-mono text-ink-muted">4 clear · 1 warn · 2 err</span>
                </div>
                <SegmentedRuleBar
                  segments={["ok", "ok", "ok", "ok", "warn", "err", "err", "pending"]}
                />
              </div>
            </div>

            <WorkflowStepRail
              steps={[
                { number: "01", title: "Upload", description: "Attach drafts against mandatory slots.", state: "complete" },
                { number: "02", title: "Verify", description: "Inspect formats, expiry & consistency.", state: "complete" },
                { number: "03", title: "Correct", description: "Follow safe remedies in Smart Fix.", state: "current" },
                { number: "04", title: "Submit", description: "Revalidate before portal upload.", state: "upcoming" },
              ]}
            />
          </div>

          {/* Checklist Filter + Rows */}
          <div className="space-y-3">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="relative w-full sm:max-w-xs">
                <Search
                  className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-subtle"
                  aria-hidden="true"
                />
                <Input
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search documents..."
                  aria-label="Search checklist documents"
                  className="h-9 bg-card pl-9"
                />
              </div>
              <div className="flex flex-wrap gap-1.5">
                {(["all", "required", "conditional", "optional"] as const).map(
                  (lvl) => (
                    <button
                      key={lvl}
                      type="button"
                      onClick={() => setAppFilter(lvl)}
                      className={`rounded-full border px-3 py-1 font-mono text-[11px] uppercase ss-transition ${
                        appFilter === lvl
                          ? "border-electric bg-electric text-white"
                          : "border-rule-strong bg-card text-ink-muted hover:border-ink hover:text-ink"
                      }`}
                    >
                      {lvl}
                    </button>
                  ),
                )}
              </div>
            </div>

            <div className="space-y-2.5">
              {filteredChecklist.length === 0 ? (
                <EmptyStatePanel
                  title="No checklist items match"
                  description="Clear the search query or switch back to All requirement levels."
                />
              ) : (
                filteredChecklist.map((item) => (
                  <DocumentChecklistRow
                    key={item.id}
                    item={item}
                    onUpload={(id) =>
                      notify(`Triggered upload slot preview for ${id}.`)
                    }
                    onPreview={(id) => {
                      notify(`Opened document preview dialog for ${id}.`);
                      setDialogOpen(true);
                    }}
                  />
                ))
              )}
            </div>
          </div>

          {/* Interactive Client-Side Validation Dropzone */}
          <UploadDropzone
            onFileValidated={(f) =>
              notify(`Locally validated "${f.name}" — no network upload performed.`)
            }
          />
        </section>

        {/* 04 — Verification Evidence & Score */}
        <section id="verification" className="scroll-mt-24 space-y-8">
          <SectionHeader
            kicker="04 · Verification Evidence"
            title="Readiness breakdown &"
            serifAccent="mismatch proofs."
            description="Deterministic weights match the backend scoring engine (40 / 30 / 30). Readiness is never framed as approval probability, and safe actions never suggest altering official records."
          />

          <div className="grid gap-6 lg:grid-cols-[0.85fr_1.15fr] lg:items-start">
            <ReadinessScorePanel
              className="min-w-0"
              total={65}
              max={100}
              readinessLabel="Needs attention"
              readinessTone="warn"
              isSimulated
              components={[
                {
                  key: "completeness",
                  label: "Required Documents",
                  score: 30,
                  maxScore: 40,
                  details: "3 of 4 confirmed requirements satisfied.",
                },
                {
                  key: "validity",
                  label: "Validity & Quality",
                  score: 25,
                  maxScore: 30,
                  details: "1 low-quality scan warning deducted.",
                },
                {
                  key: "consistency",
                  label: "Cross-Document Identity",
                  score: 10,
                  maxScore: 30,
                  details: "Detected 1 cross-document name variance.",
                },
              ]}
            />

            <DocumentDiffComparison
              className="min-w-0"
              leftTitle="Application Draft Form"
              leftMeta="Editable draft · Synthetic"
              leftFields={[
                { label: "Entered full name", value: "Aarav Deshmukh", state: "warn" },
                { label: "Date of birth", value: "14 Aug 2004", state: "neutral" },
                { label: "ID suffix (masked)", value: "•••• 9914", state: "neutral" },
              ]}
              rightTitle="National ID Copy"
              rightMeta="Official record extract · Synthetic"
              rightFields={[
                { label: "Legal full name", value: "Aarav Kumar Deshmukh", state: "warn" },
                { label: "Date of birth", value: "14 Aug 2004", state: "neutral" },
                { label: "ID suffix (masked)", value: "•••• 9914", state: "neutral" },
              ]}
              summary="Middle name omitted on draft form"
              safeAction="Update your draft application form to match the legal name on your official ID. Never edit official identity records or certificates."
            />
          </div>
        </section>

        {/* 05 — Loading, Empty & Error States */}
        <section id="states" className="scroll-mt-24 space-y-6">
          <SectionHeader
            kicker="05 · Resilient States"
            title="Skeletons, empty states &"
            serifAccent="recovery."
            description="Every asynchronous surface handles loading, empty, and failure states calmly without layout shifts or cryptic error dumps."
          />

          <div className="grid gap-4 lg:grid-cols-2">
            <div className="min-w-0 space-y-3">
              <CardSkeleton />
              <ChecklistRowSkeleton />
            </div>
            <EmptyStatePanel
              className="min-w-0"
              title="No verification runs yet"
              description="Confirm your requirements and upload your documents to generate your first deterministic readiness report."
              action={
                <Button size="sm" onClick={() => setDialogOpen(true)}>
                  Preview dialog
                </Button>
              }
            />
          </div>

          <ErrorStateBanner
            title="Storage cleanup failed during replacement"
            code="STORAGE_CLEANUP_FAILED"
            message="The previous file could not be removed from private storage. Your existing document record was preserved so you can retry safely."
            onRetry={() => notify("Retry action triggered (preview).")}
          />
        </section>

        {/* 06 — AI Assistant Components */}
        <section id="assistant" className="scroll-mt-24 space-y-6">
          <SectionHeader
            kicker="06 · Contextual Companion"
            title="AI Assistant message"
            serifAccent="components."
            description="Prepared for desktop collapsible panels and mobile bottom sheets. Displays an honest backend_unavailable notice until the shared Assistant Edge Function exists."
          />

          <div className="space-y-4 rounded-xl border border-rule-strong bg-porcelain-recessed p-4 sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap gap-1.5">
                {(
                  [
                    ["sample", "Conversation"],
                    ["loading", "Loading"],
                    ["error", "Error"],
                    ["backend_unavailable", "Endpoint pending"],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setAssistantState(key)}
                    className={`rounded-full border px-3 py-1 text-xs font-semibold ss-transition ${
                      assistantState === key
                        ? "border-ink bg-ink text-porcelain"
                        : "border-rule-strong bg-card text-ink-muted hover:text-ink"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => setDrawerOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-rule-strong bg-card px-3 py-1.5 text-xs font-semibold text-ink ss-transition hover:border-electric hover:text-electric"
              >
                Preview in slide-over drawer
                <ArrowRight className="size-3.5" aria-hidden="true" />
              </button>
            </div>

            <div className="space-y-3 rounded-xl border border-rule bg-porcelain p-4 sm:p-5">
              {assistantState === "sample" ? (
                <>
                  <AssistantPromptChips
                    prompts={[
                      "What should I upload next?",
                      "Why is my income certificate flagged?",
                      "How do I fix a name mismatch safely?",
                    ]}
                    onSelect={(p) => notify(`Selected prompt: "${p}"`)}
                  />
                  <AssistantUserMessage text="How do I fix the name mismatch between my draft form and my ID?" />
                  <AssistantReplyMessage
                    isSimulated
                    text="Update the Full Name field on your editable draft application form to match the exact legal string on your National ID. Do not alter your official ID document."
                    citations={[
                      { label: "National ID Copy", verified: true },
                      { label: "Portal Name Policy", verified: false },
                    ]}
                    note="Illustrative preview only · Readiness checks are informational."
                  />
                </>
              ) : (
                <AssistantStatusNotice
                  state={assistantState}
                  onRetry={() => setAssistantState("sample")}
                />
              )}
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-rule bg-background py-8">
        <div className="mx-auto flex w-full max-w-[1220px] flex-wrap items-center justify-between gap-4 px-4 text-xs text-ink-subtle sm:px-7">
          <div className="flex flex-wrap items-center gap-3">
            <BrandMark size="sm" />
            <span className="font-mono">
              Phase 02A · 1B Electric Porcelain Design System · Synthetic preview
            </span>
          </div>
          <Link href="/" prefetch={false} className="font-medium text-ink-muted hover:text-ink">
            Return to app root →
          </Link>
        </div>
      </footer>

      {/* Accessible Dialog Preview */}
      <PorcelainDialog
        open={dialogOpen}
        onClose={() => setDialogOpen(false)}
        title="Document Preview Dialog"
        description="Synthetic specimen rendered inside an accessible focus-managed Electric Porcelain dialog."
        footer={
          <>
            <Button variant="outline" size="sm" onClick={() => setDialogOpen(false)}>
              Close
            </Button>
            <Button size="sm" onClick={() => setDialogOpen(false)}>
              Done
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-mono text-xs text-ink">
              income_cert_2025.jpg
            </span>
            <StatusPill tone="err">Needs correction</StatusPill>
          </div>
          <p className="rounded-lg border border-rule bg-porcelain px-3.5 py-2.5 text-xs leading-relaxed text-ink">
            In production, authenticated short-lived signed URLs from the
            private <span className="font-mono">application-documents</span>{" "}
            bucket will render here. Press <kbd className="rounded border border-rule-strong bg-card px-1.5 py-0.5 font-mono text-[10px]">Esc</kbd>{" "}
            or click outside to close.
          </p>
        </div>
      </PorcelainDialog>

      {/* Accessible Slide-Over Drawer Preview */}
      <PorcelainDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title="SUBMITSAFE Assistant"
        description="Contextual checklist companion (simulated drawer preview)"
        footer={
          <div className="flex items-center justify-between gap-2 text-xs text-ink-subtle">
            <span>No live backend endpoint connected</span>
            <button
              type="button"
              onClick={() => setDrawerOpen(false)}
              className="font-semibold text-electric hover:underline"
            >
              Close
            </button>
          </div>
        }
      >
        <div className="space-y-4">
          <AssistantStatusNotice state="backend_unavailable" />
          <AssistantPromptChips
            prompts={[
              "What documents do I need?",
              "What expired before the deadline?",
              "What should I upload next?",
            ]}
            onSelect={(p) => notify(`Drawer prompt clicked: "${p}"`)}
          />
          <AssistantReplyMessage
            isSimulated
            text="Your Merit Scholarship checklist currently has 1 missing mandatory letter and 1 expired JPG income certificate."
            citations={[{ label: "Confirmed Checklist Rules", verified: true }]}
          />
        </div>
      </PorcelainDrawer>
    </div>
  );
}
