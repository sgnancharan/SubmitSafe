"use client";

import {
  AlertTriangle,
  Bookmark,
  Building2,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  ExternalLink,
  FileText,
  Globe,
  ShieldAlert,
  ShieldCheck,
  Upload,
} from "lucide-react";
import * as React from "react";
import { cn } from "cn";
import {
  scopeLabel,
  verificationStatusMeta,
} from "@/lib/research/readiness";
import type {
  ResearchRequirementDto,
  UserTrackingStatus,
} from "@/lib/research/types";
import { isSafeExternalHttpsUrl } from "@/lib/workspace/security-guards";

interface DocumentAcquisitionCardProps {
  requirement: ResearchRequirementDto;
  updatingStatus?: boolean;
  onUpdateTracking: (
    requirementId: string,
    status: UserTrackingStatus,
  ) => void;
  onUploadClick?: (requirement: ResearchRequirementDto) => void;
}

const TRACKING_LABEL: Record<UserTrackingStatus, string> = {
  missing: "Missing",
  already_available: "Marked available (not yet verified)",
  obtaining: "In progress",
  uploaded: "Uploaded",
  saved_for_later: "Saved for later",
};

function safeUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  if (isSafeExternalHttpsUrl(raw)) return raw;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "http:" ? parsed.toString() : null;
  } catch {
    return null;
  }
}

export function DocumentAcquisitionCard({
  requirement,
  updatingStatus = false,
  onUpdateTracking,
  onUploadClick,
}: DocumentAcquisitionCardProps) {
  const [expanded, setExpanded] = React.useState(false);
  const vMeta = verificationStatusMeta(requirement.verification_status);
  const guide = requirement.acquisition_guide ?? {};
  const verifiedSourceUrl = safeUrl(requirement.official_source_url);
  const portalUrl = safeUrl(guide.onlineProcedure?.portalUrl);

  const toneClasses = {
    ok: "border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200",
    warn: "border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-200",
    bad: "border-destructive/30 bg-destructive/10 text-destructive",
    neutral: "border-rule bg-muted text-ink-muted",
  }[vMeta.tone];

  return (
    <article className="rounded-xl border border-rule bg-card transition">
      <div className="p-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <FileText
                className="h-4 w-4 shrink-0 text-primary"
                aria-hidden="true"
              />
              <h3 className="text-sm font-semibold text-ink">
                {requirement.document_name || requirement.claim_title}
              </h3>
              <span
                className={cn(
                  "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold tracking-wide",
                  toneClasses,
                )}
              >
                {vMeta.tone === "ok" ? (
                  <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                ) : (
                  <ShieldAlert className="h-3 w-3" aria-hidden="true" />
                )}
                {vMeta.label}
              </span>
            </div>

            <p className="mt-1 text-xs text-ink-muted">
              <span className="font-medium text-ink">Status:</span>{" "}
              {TRACKING_LABEL[requirement.user_tracking_status]} ·{" "}
              {scopeLabel(requirement.requirement_scope)}
            </p>
          </div>

          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            aria-expanded={expanded}
            className="inline-flex shrink-0 items-center gap-1 rounded-md border border-rule bg-background px-2.5 py-1.5 text-xs font-medium text-ink hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {expanded ? "Hide guide" : "How to obtain"}
            {expanded ? (
              <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
            )}
          </button>
        </div>

        <div className="mt-3 space-y-1.5 text-xs text-ink">
          <p>
            <span className="font-medium text-ink-muted">Why you need it:</span>{" "}
            {requirement.why_required}
          </p>
          {requirement.condition_explanation ? (
            <p>
              <span className="font-medium text-ink-muted">When required:</span>{" "}
              {requirement.condition_explanation}
            </p>
          ) : null}
          {requirement.issuing_authority || guide.issuingAuthority ? (
            <p className="flex items-center gap-1.5">
              <Building2
                className="h-3.5 w-3.5 shrink-0 text-ink-muted"
                aria-hidden="true"
              />
              <span>
                <span className="font-medium text-ink-muted">Issued by:</span>{" "}
                {requirement.issuing_authority || guide.issuingAuthority}
              </span>
            </p>
          ) : null}
        </div>

        {requirement.conflict_notes ? (
          <div className="mt-3 flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>
              <strong>Conflicting sources:</strong> {requirement.conflict_notes}
            </span>
          </div>
        ) : null}

        {/* Action bar */}
        <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-rule pt-3">
          {onUploadClick ? (
            <button
              type="button"
              onClick={() => onUploadClick(requirement)}
              className="inline-flex items-center gap-1.5 rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground hover:opacity-90"
            >
              <Upload className="h-3.5 w-3.5" aria-hidden="true" />
              Upload document
            </button>
          ) : null}

          <button
            type="button"
            disabled={updatingStatus}
            onClick={() =>
              onUpdateTracking(
                requirement.id,
                requirement.user_tracking_status === "already_available"
                  ? "missing"
                  : "already_available",
              )
            }
            className="inline-flex items-center gap-1.5 rounded-md border border-rule bg-background px-2.5 py-1.5 text-xs font-medium text-ink hover:bg-muted disabled:opacity-50"
          >
            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
            {requirement.user_tracking_status === "already_available"
              ? "Reset to missing"
              : "Mark as already available"}
          </button>

          <button
            type="button"
            disabled={updatingStatus}
            onClick={() =>
              onUpdateTracking(requirement.id, "obtaining")
            }
            className="inline-flex items-center gap-1.5 rounded-md border border-rule bg-background px-2.5 py-1.5 text-xs font-medium text-ink hover:bg-muted disabled:opacity-50"
          >
            <Clock className="h-3.5 w-3.5" aria-hidden="true" />
            Obtaining
          </button>

          <button
            type="button"
            disabled={updatingStatus}
            onClick={() =>
              onUpdateTracking(requirement.id, "saved_for_later")
            }
            className="inline-flex items-center gap-1.5 rounded-md border border-rule bg-background px-2.5 py-1.5 text-xs font-medium text-ink hover:bg-muted disabled:opacity-50"
          >
            <Bookmark className="h-3.5 w-3.5" aria-hidden="true" />
            Save for later
          </button>

          {verifiedSourceUrl ? (
            <a
              href={verifiedSourceUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="ml-auto inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
            >
              Official source
              <ExternalLink className="h-3 w-3" aria-hidden="true" />
            </a>
          ) : null}
        </div>
      </div>

      {/* Expandable acquisition guide */}
      {expanded ? (
        <div className="space-y-4 border-t border-rule bg-background/50 p-4 text-xs">
          <div className="rounded-md border border-rule bg-card px-3 py-2 text-ink-muted">
            <strong className="text-ink">Verification note:</strong>{" "}
            {requirement.verification_reason}
            {requirement.cross_check_count > 1
              ? ` Cross-checked across ${requirement.cross_check_count} sources.`
              : ""}
          </div>

          {/* Online acquisition */}
          <section className="space-y-1.5">
            <h4 className="flex items-center gap-1.5 font-semibold text-ink">
              <Globe className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
              Online acquisition procedure
            </h4>
            {guide.onlineProcedure?.available ? (
              <div className="space-y-1.5 pl-5">
                {portalUrl ? (
                  <p>
                    Portal:{" "}
                    <a
                      href={portalUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-medium text-primary hover:underline"
                    >
                      {guide.onlineProcedure.portalName || portalUrl}
                    </a>
                  </p>
                ) : null}
                {guide.onlineProcedure.steps.length > 0 ? (
                  <ol className="list-decimal space-y-1 pl-4 text-ink-muted">
                    {guide.onlineProcedure.steps.map((step, i) => (
                      <li key={i}>{step}</li>
                    ))}
                  </ol>
                ) : (
                  <p className="text-ink-muted">
                    Step-by-step online navigation was not verified from
                    official documentation. Check the official portal link.
                  </p>
                )}
              </div>
            ) : (
              <p className="pl-5 text-ink-muted">
                Verified online application instructions are not available for
                this source. Check with the issuing authority.
              </p>
            )}
          </section>

          {/* Offline acquisition */}
          <section className="space-y-1.5">
            <h4 className="flex items-center gap-1.5 font-semibold text-ink">
              <Building2
                className="h-3.5 w-3.5 text-primary"
                aria-hidden="true"
              />
              Offline acquisition procedure
            </h4>
            {guide.offlineProcedure?.available ? (
              <div className="space-y-1.5 pl-5">
                {guide.offlineProcedure.officeToVisit ? (
                  <p className="text-ink">
                    Office: {guide.offlineProcedure.officeToVisit}
                  </p>
                ) : null}
                {guide.offlineProcedure.steps.length > 0 ? (
                  <ol className="list-decimal space-y-1 pl-4 text-ink-muted">
                    {guide.offlineProcedure.steps.map((s, i) => (
                      <li key={i}>{s}</li>
                    ))}
                  </ol>
                ) : null}
                {guide.offlineProcedure.whatToCarry.length > 0 ? (
                  <p className="text-ink-muted">
                    <strong className="text-ink">What to carry:</strong>{" "}
                    {guide.offlineProcedure.whatToCarry.join(", ")}
                  </p>
                ) : null}
              </div>
            ) : (
              <p className="pl-5 text-ink-muted">
                Verified offline office instructions are not published in the
                extracted sources. Confirm with the relevant authority.
              </p>
            )}
          </section>

          {/* Supporting documents */}
          {guide.supportingDocuments && guide.supportingDocuments.length > 0 ? (
            <section className="space-y-1">
              <h4 className="font-semibold text-ink">
                Supporting documents to obtain this item
              </h4>
              <ul className="list-disc space-y-0.5 pl-9 text-ink-muted">
                {guide.supportingDocuments.map((d, i) => (
                  <li key={i}>{d}</li>
                ))}
              </ul>
            </section>
          ) : null}

          {/* Fees & processing time */}
          <section className="grid gap-2 sm:grid-cols-2">
            <div className="rounded-md border border-rule bg-card p-2.5">
              <p className="text-[11px] font-medium text-ink-muted">
                Official fee
              </p>
              <p className="mt-0.5 text-xs text-ink">
                {guide.officialFee ||
                  "Fee or processing time not confirmed. Check with the issuing authority."}
              </p>
            </div>
            <div className="rounded-md border border-rule bg-card p-2.5">
              <p className="text-[11px] font-medium text-ink-muted">
                Processing time
              </p>
              <p className="mt-0.5 text-xs text-ink">
                {guide.processingTime ||
                  "Fee or processing time not confirmed. Check with the issuing authority."}
              </p>
            </div>
          </section>

          {/* Alternatives & special situations */}
          {guide.alternativesAndSpecialCases &&
          guide.alternativesAndSpecialCases.length > 0 ? (
            <section className="space-y-1">
              <h4 className="font-semibold text-ink">
                Alternatives &amp; special situations
              </h4>
              <ul className="list-disc space-y-0.5 pl-9 text-ink-muted">
                {guide.alternativesAndSpecialCases.map((alt, i) => (
                  <li key={i}>{alt}</li>
                ))}
              </ul>
            </section>
          ) : null}

          {/* Action links */}
          {guide.actionLinks && guide.actionLinks.length > 0 ? (
            <section className="space-y-1.5">
              <h4 className="font-semibold text-ink">Verified action links</h4>
              <div className="flex flex-wrap gap-2">
                {guide.actionLinks.map((link) => {
                  const href = safeUrl(link.url);
                  if (!href) return null;
                  return (
                    <a
                      key={href}
                      href={href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={cn(
                        "inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-xs font-medium transition hover:underline",
                        link.isOfficial
                          ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200"
                          : "border-rule bg-card text-ink-muted",
                      )}
                    >
                      {link.label}
                      <span className="text-[10px] opacity-75">
                        ({link.isOfficial ? "Official" : "Informational"})
                      </span>
                      <ExternalLink className="h-3 w-3" aria-hidden="true" />
                    </a>
                  );
                })}
              </div>
            </section>
          ) : null}

          {/* Supporting excerpts */}
          {requirement.supporting_evidence.length > 0 ? (
            <section className="space-y-1.5">
              <h4 className="font-semibold text-ink">Supporting evidence</h4>
              <div className="space-y-2">
                {requirement.supporting_evidence.map((ev, i) => {
                  const srcHref = safeUrl(ev.sourceUrl);
                  return (
                    <blockquote
                      key={i}
                      className="rounded-md border border-rule bg-card p-2.5 text-ink-muted"
                    >
                      <p className="italic">&ldquo;{ev.excerpt}&rdquo;</p>
                      <footer className="mt-1 flex flex-wrap items-center gap-2 text-[11px]">
                        {srcHref ? (
                          <a
                            href={srcHref}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="font-medium text-primary hover:underline"
                          >
                            {ev.sourceTitle}
                          </a>
                        ) : (
                          <span>{ev.sourceTitle}</span>
                        )}
                        <span>
                          Tier {ev.authorityTier} ·{" "}
                          {ev.verifiedInScrapedContent
                            ? "Matched scraped text"
                            : "Unmatched excerpt"}
                        </span>
                      </footer>
                    </blockquote>
                  );
                })}
              </div>
            </section>
          ) : null}

          <p className="text-[11px] text-ink-muted">
            Note: Automated document and requirement checks assist preparation
            only and do not constitute official legal verification or acceptance
            by an authority.
          </p>
        </div>
      ) : null}
    </article>
  );
}
