"use client";

import {
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ExternalLink,
  HelpCircle,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import * as React from "react";
import { cn } from "cn";
import { StatusPill } from "@/components/design-system";
import {
  filterSafeCitedUrls,
  type AssistantProvenanceViewModel,
} from "@/lib/workspace/assistant-types";

/**
 * Structured provenance-aware renderer aligned to `AssistantResponse` from
 * `origin/backend-dev` commit `7169dc5` (`contracts/types.ts`).
 *
 * Keeps `answer`, `confirmedFacts`, `verifiedOfficialGuidance`,
 * `unverifiedStarterGuidance`, `aiSuggestions`, `cannotVerify`, `citedUrls`
 * (`string[]`), `contextSummary` (structured object), and `disclaimer`
 * visually distinct so unverified guidance never looks equivalent to
 * confirmed requirements or verified official sources.
 */
export function AssistantProvenanceResponse({
  response,
}: {
  response: AssistantProvenanceViewModel;
}) {
  const [starterOpen, setStarterOpen] = React.useState(true);
  const [contextOpen, setContextOpen] = React.useState(false);

  const safeUrls = filterSafeCitedUrls(response.citedUrls);
  const ctx = response.contextSummary;

  return (
    <div className="space-y-2.5 rounded-xl rounded-tl-sm border border-rule-strong bg-card p-3.5 text-xs text-ink shadow-[var(--shadow-paper)]">
      {/* Header badge */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 font-semibold text-ink">
          <Sparkles className="size-3.5 text-electric" aria-hidden="true" />
          SUBMITSAFE Assistant
        </span>
        {response.isSyntheticFixture ? (
          <StatusPill tone="simulated">Synthetic fixture</StatusPill>
        ) : null}
      </div>

      {/* 1. Main assistant answer (`answer`) */}
      <p className="text-[13px] leading-relaxed text-ink">{response.answer}</p>

      {/* 2. Confirmed facts (`confirmedFacts`) */}
      {response.confirmedFacts.length > 0 ? (
        <section className="space-y-1.5 rounded-lg border border-success-border bg-success-bg/70 p-2.5">
          <div className="flex items-center gap-1.5 font-mono text-[10px] font-semibold uppercase tracking-[0.05em] text-success">
            <CheckCircle2 className="size-3.5 shrink-0" aria-hidden="true" />
            <span>Confirmed facts</span>
          </div>
          <ul className="space-y-1 pl-4 text-ink list-disc">
            {response.confirmedFacts.map((fact, idx) => (
              <li key={`${idx}-${fact}`} className="leading-relaxed">
                {fact}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {/* 3. Verified official guidance (`verifiedOfficialGuidance`) */}
      {response.verifiedOfficialGuidance.length > 0 ? (
        <section className="space-y-1.5 rounded-lg border border-success-border bg-card p-2.5">
          <div className="flex items-center gap-1.5 font-mono text-[10px] font-semibold uppercase tracking-[0.05em] text-success">
            <ShieldCheck className="size-3.5 shrink-0" aria-hidden="true" />
            <span>Verified official guidance</span>
          </div>
          <ul className="space-y-1 pl-4 text-ink list-disc">
            {response.verifiedOfficialGuidance.map((item, idx) => (
              <li key={`${idx}-${item}`} className="leading-relaxed">
                {item}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {/* 4. Unverified starter guidance (`unverifiedStarterGuidance`) */}
      {response.unverifiedStarterGuidance.length > 0 ? (
        <section className="rounded-lg border border-dashed border-warning-border bg-warning-bg/70 p-2.5">
          <button
            type="button"
            aria-expanded={starterOpen}
            onClick={() => setStarterOpen((prev) => !prev)}
            className="flex w-full items-center justify-between gap-2 text-left"
          >
            <span className="flex items-center gap-1.5 font-mono text-[10px] font-semibold uppercase tracking-[0.05em] text-warning">
              <BookOpen className="size-3.5 shrink-0" aria-hidden="true" />
              <span>Unverified starter guidance</span>
            </span>
            <ChevronDown
              className={cn(
                "size-3.5 text-warning transition-transform",
                starterOpen && "rotate-180",
              )}
              aria-hidden="true"
            />
          </button>
          {starterOpen ? (
            <ul className="mt-1.5 space-y-1 pl-4 text-ink list-disc">
              {response.unverifiedStarterGuidance.map((item, idx) => (
                <li key={`${idx}-${item}`} className="leading-relaxed">
                  {item}
                </li>
              ))}
            </ul>
          ) : null}
        </section>
      ) : null}

      {/* 5. AI-generated suggestions (`aiSuggestions`) */}
      {response.aiSuggestions.length > 0 ? (
        <section className="space-y-1.5 rounded-lg border border-electric-tint bg-electric-wash/70 p-2.5">
          <div className="flex items-center gap-1.5 font-mono text-[10px] font-semibold uppercase tracking-[0.05em] text-electric">
            <Sparkles className="size-3.5 shrink-0" aria-hidden="true" />
            <span>AI suggestions</span>
          </div>
          <ul className="space-y-1 pl-4 text-ink list-disc">
            {response.aiSuggestions.map((item, idx) => (
              <li key={`${idx}-${item}`} className="leading-relaxed">
                {item}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {/* 6. Cannot verify (`cannotVerify`) */}
      {response.cannotVerify.length > 0 ? (
        <section className="space-y-1.5 rounded-lg border border-rule-strong bg-porcelain-recessed p-2.5">
          <div className="flex items-center gap-1.5 font-mono text-[10px] font-semibold uppercase tracking-[0.05em] text-ink-muted">
            <HelpCircle className="size-3.5 shrink-0" aria-hidden="true" />
            <span>Cannot verify</span>
          </div>
          <ul className="space-y-1 pl-4 text-ink-muted list-disc">
            {response.cannotVerify.map((item, idx) => (
              <li key={`${idx}-${item}`} className="leading-relaxed">
                {item}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {/* 7. Official allowlisted source references (`citedUrls: string[]`) */}
      {safeUrls.length > 0 ? (
        <section className="space-y-1.5 border-t border-rule pt-2">
          <span className="font-mono text-[10px] uppercase tracking-[0.05em] text-ink-subtle">
            Verified source references
          </span>
          <div className="flex flex-wrap gap-1.5">
            {safeUrls.map((url) => (
              <a
                key={url}
                href={url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex max-w-full items-center gap-1 rounded-[4px] border border-success-border bg-success-bg px-2 py-0.5 text-[11px] font-medium text-success hover:underline break-all"
              >
                <span>{url}</span>
                <ExternalLink
                  className="size-3 shrink-0"
                  aria-hidden="true"
                />
              </a>
            ))}
          </div>
        </section>
      ) : null}

      {/* 8. Application context summary (`AssistantContextSummary`) */}
      {ctx ? (
        <div className="border-t border-rule pt-2">
          <button
            type="button"
            aria-expanded={contextOpen}
            onClick={() => setContextOpen((prev) => !prev)}
            className="flex w-full items-center justify-between gap-2 font-mono text-[10px] text-ink-subtle hover:text-ink"
          >
            <span>Application context summary</span>
            <ChevronDown
              className={cn(
                "size-3 transition-transform",
                contextOpen && "rotate-180",
              )}
              aria-hidden="true"
            />
          </button>
          {contextOpen ? (
            <dl className="mt-1.5 grid grid-cols-2 gap-x-3 gap-y-1 rounded-md bg-porcelain px-2.5 py-2 font-mono text-[10.5px] text-ink-muted tabular-nums">
              <div className="flex justify-between gap-2">
                <dt>Confirmed rules</dt>
                <dd className="font-semibold text-ink">
                  {ctx.confirmedRequirementCount}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt>Proposed drafts</dt>
                <dd className="font-semibold text-ink">
                  {ctx.proposedRequirementCount}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt>Verified templates</dt>
                <dd className="font-semibold text-ink">
                  {ctx.verifiedOfficialTemplateCount}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt>Starter templates</dt>
                <dd className="font-semibold text-ink">
                  {ctx.starterUnverifiedTemplateCount}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt>Uploaded docs</dt>
                <dd className="font-semibold text-ink">
                  {ctx.uploadedDocumentCount}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt>Active run</dt>
                <dd className="font-semibold text-ink">
                  {ctx.hasActiveVerificationRun ? "Yes" : "No"}
                </dd>
              </div>
              {response.model ? (
                <div className="col-span-2 flex justify-between gap-2 border-t border-rule pt-1 mt-0.5 text-[10px]">
                  <dt>Model</dt>
                  <dd className="text-ink-subtle truncate">{response.model}</dd>
                </div>
              ) : null}
            </dl>
          ) : null}
        </div>
      ) : null}

      {/* Disclaimer (`disclaimer`) */}
      {response.disclaimer ? (
        <p className="border-t border-rule pt-2 text-[10.5px] leading-relaxed text-ink-subtle">
          {response.disclaimer}
        </p>
      ) : null}
    </div>
  );
}
