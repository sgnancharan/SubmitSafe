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
 * Conversational, provenance-aware renderer aligned to `AssistantResponse`
 * (`origin/backend-dev` commit `7169dc5`).
 *
 * Default view stays calm and readable:
 * 1. Direct answer
 * 2. Essential actionable guidance (up to 2 concise notes)
 * 3. Single compact collapsible "Guidance & sources" disclosure preserving
 *    every backend provenance category, verified links, snapshot summary,
 *    and disclaimer without exposing technical field names.
 */
export function AssistantProvenanceResponse({
  response,
  snapshotStale = false,
}: {
  response: AssistantProvenanceViewModel;
  /** True when live workspace counts changed after this response was generated. */
  snapshotStale?: boolean;
}) {
  const [detailsOpen, setDetailsOpen] = React.useState(false);

  const safeUrls = filterSafeCitedUrls(response.citedUrls);
  const ctx = response.contextSummary;

  const essentialNotes = React.useMemo(() => {
    const picked: string[] = [];
    if (response.aiSuggestions.length > 0) {
      picked.push(response.aiSuggestions[0]);
    }
    if (response.cannotVerify.length > 0 && picked.length < 2) {
      picked.push(response.cannotVerify[0]);
    }
    return picked;
  }, [response.aiSuggestions, response.cannotVerify]);

  const hasDetails =
    response.confirmedFacts.length > 0 ||
    response.verifiedOfficialGuidance.length > 0 ||
    response.unverifiedStarterGuidance.length > 0 ||
    response.aiSuggestions.length > 0 ||
    response.cannotVerify.length > 0 ||
    safeUrls.length > 0 ||
    Boolean(ctx) ||
    Boolean(response.disclaimer);

  const sourceCount =
    safeUrls.length +
    response.confirmedFacts.length +
    response.verifiedOfficialGuidance.length;

  return (
    <div className="space-y-2 rounded-xl rounded-tl-sm border border-rule bg-card px-3.5 py-3 text-xs text-ink">
      {/* Subtle header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-ink-muted">
          <Sparkles className="size-3 text-electric" aria-hidden="true" />
          Assistant
        </span>
        <div className="flex items-center gap-1.5">
          {snapshotStale ? (
            <span className="text-[10px] font-medium text-warning">
              Earlier context
            </span>
          ) : null}
          {response.isSyntheticFixture ? (
            <StatusPill tone="simulated">Preview</StatusPill>
          ) : null}
        </div>
      </div>

      {/* 1. Direct answer */}
      <p className="text-[13px] leading-relaxed text-ink">{response.answer}</p>

      {/* 2. Essential actionable guidance */}
      {essentialNotes.length > 0 ? (
        <ul className="space-y-1 border-l-2 border-electric-tint pl-2.5 text-[12px] leading-snug text-ink-muted">
          {essentialNotes.map((note, idx) => (
            <li key={`${idx}-${note}`}>{note}</li>
          ))}
        </ul>
      ) : null}

      {/* Snapshot drift notice */}
      {snapshotStale ? (
        <p className="text-[11px] leading-snug text-warning">
          Your application files or requirements changed after this reply.
        </p>
      ) : null}

      {/* 3. Progressive disclosure for full provenance & sources */}
      {hasDetails ? (
        <div className="border-t border-rule pt-2">
          <button
            type="button"
            aria-expanded={detailsOpen}
            onClick={() => setDetailsOpen((prev) => !prev)}
            className="flex w-full items-center justify-between gap-2 text-left text-[11.5px] font-medium text-ink-muted ss-transition hover:text-ink"
          >
            <span>
              Guidance &amp; sources
              {sourceCount > 0 ? ` (${sourceCount})` : ""}
            </span>
            <ChevronDown
              className={cn(
                "size-3.5 shrink-0 transition-transform",
                detailsOpen && "rotate-180",
              )}
              aria-hidden="true"
            />
          </button>

          {detailsOpen ? (
            <div className="mt-2.5 space-y-2.5 text-[11.5px] leading-relaxed">
              {response.confirmedFacts.length > 0 ? (
                <section className="space-y-1">
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold text-success">
                    <CheckCircle2 className="size-3 shrink-0" aria-hidden="true" />
                    <span>Confirmed facts</span>
                  </div>
                  <ul className="list-disc space-y-0.5 pl-4 text-ink">
                    {response.confirmedFacts.map((fact, idx) => (
                      <li key={`${idx}-${fact}`}>{fact}</li>
                    ))}
                  </ul>
                </section>
              ) : null}

              {response.verifiedOfficialGuidance.length > 0 ? (
                <section className="space-y-1">
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold text-success">
                    <ShieldCheck className="size-3 shrink-0" aria-hidden="true" />
                    <span>Verified official guidance</span>
                  </div>
                  <ul className="list-disc space-y-0.5 pl-4 text-ink">
                    {response.verifiedOfficialGuidance.map((item, idx) => (
                      <li key={`${idx}-${item}`}>{item}</li>
                    ))}
                  </ul>
                </section>
              ) : null}

              {response.unverifiedStarterGuidance.length > 0 ? (
                <section className="space-y-1 rounded-md border border-dashed border-warning-border bg-warning-bg/60 px-2.5 py-2">
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold text-warning">
                    <BookOpen className="size-3 shrink-0" aria-hidden="true" />
                    <span>Unverified starter guidance</span>
                  </div>
                  <ul className="list-disc space-y-0.5 pl-4 text-ink">
                    {response.unverifiedStarterGuidance.map((item, idx) => (
                      <li key={`${idx}-${item}`}>{item}</li>
                    ))}
                  </ul>
                </section>
              ) : null}

              {response.aiSuggestions.length > 0 ? (
                <section className="space-y-1">
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold text-electric">
                    <Sparkles className="size-3 shrink-0" aria-hidden="true" />
                    <span>Suggestions</span>
                  </div>
                  <ul className="list-disc space-y-0.5 pl-4 text-ink">
                    {response.aiSuggestions.map((item, idx) => (
                      <li key={`${idx}-${item}`}>{item}</li>
                    ))}
                  </ul>
                </section>
              ) : null}

              {response.cannotVerify.length > 0 ? (
                <section className="space-y-1">
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold text-ink-muted">
                    <HelpCircle className="size-3 shrink-0" aria-hidden="true" />
                    <span>What cannot be verified</span>
                  </div>
                  <ul className="list-disc space-y-0.5 pl-4 text-ink-muted">
                    {response.cannotVerify.map((item, idx) => (
                      <li key={`${idx}-${item}`}>{item}</li>
                    ))}
                  </ul>
                </section>
              ) : null}

              {safeUrls.length > 0 ? (
                <section className="space-y-1">
                  <div className="text-[11px] font-semibold text-ink-muted">
                    Verified official links
                  </div>
                  <div className="flex flex-col gap-1">
                    {safeUrls.map((url) => (
                      <a
                        key={url}
                        href={url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 break-all text-[11px] font-medium text-success hover:underline"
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

              {ctx ? (
                <dl className="grid grid-cols-2 gap-x-3 gap-y-1 rounded-md bg-porcelain px-2.5 py-2 text-[11px] text-ink-muted tabular-nums">
                  <div className="flex justify-between gap-2">
                    <dt>Confirmed rules</dt>
                    <dd className="font-semibold text-ink">
                      {ctx.confirmedRequirementCount}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt>Uploaded files</dt>
                    <dd className="font-semibold text-ink">
                      {ctx.uploadedDocumentCount}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt>Proposed drafts</dt>
                    <dd className="font-semibold text-ink">
                      {ctx.proposedRequirementCount}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt>Starter guides</dt>
                    <dd className="font-semibold text-ink">
                      {ctx.starterUnverifiedTemplateCount}
                    </dd>
                  </div>
                  <div className="col-span-2 flex justify-between gap-2 border-t border-rule pt-1 text-[10.5px]">
                    <dt>Snapshot taken</dt>
                    <dd className="text-ink-subtle">
                      {snapshotStale ? "Before latest edits" : "Matches current state"}
                    </dd>
                  </div>
                </dl>
              ) : null}

              {response.disclaimer ? (
                <p className="text-[10.5px] text-ink-subtle">
                  {response.disclaimer}
                </p>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
