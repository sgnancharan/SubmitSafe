"use client";

import { AlertTriangle, Check, CheckCircle2, FileSearch, X } from "lucide-react";
import * as React from "react";
import { FormStatusBanner } from "@/components/auth/form-feedback";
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
import { getBrowserEdgeClient } from "@/lib/api/browser-edge-client";
import {
  type ApplicationRequirementDto,
  EdgeFunctionError,
} from "@/lib/api/edge-client";
import { formatAcceptedFormats } from "@/lib/workspace/checklist-adapter";
import { formatDocumentTypeLabel } from "@/lib/workspace/document-helpers";
import { isSafeExternalHttpsUrl } from "@/lib/workspace/security-guards";
import type {
  SystemRequirementSummary,
  WorkspaceDocumentSummary,
} from "@/lib/workspace/server-queries";

interface RequirementsPanelProps {
  applicationId: string;
  systemTemplates: SystemRequirementSummary[];
  applicationRequirements: ApplicationRequirementDto[];
  documents: WorkspaceDocumentSummary[];
  migration0004Pending: boolean;
  onRefresh: () => void;
}

export function RequirementsPanel({
  applicationId,
  systemTemplates,
  applicationRequirements,
  documents,
  migration0004Pending,
  onRefresh,
}: RequirementsPanelProps) {
  const [sourceType, setSourceType] = React.useState<"text" | "document">(
    "text",
  );
  const [guidelineText, setGuidelineText] = React.useState("");
  const [sourceDocumentId, setSourceDocumentId] = React.useState(
    documents[0]?.id ?? "",
  );
  const [extracting, setExtracting] = React.useState(false);
  const [savingId, setSavingId] = React.useState<string | null>(null);
  const [edits, setEdits] = React.useState<
    Record<
      string,
      {
        title: string;
        requiredDocumentType: string;
        isMandatory: boolean;
        validityGuidance: string;
        obtainInstructions: string;
      }
    >
  >({});
  const [banner, setBanner] = React.useState<{
    variant: "error" | "success" | "info";
    message: string;
  } | null>(null);

  const proposedReqs = applicationRequirements.filter(
    (r) => r.status === "proposed",
  );
  const confirmedReqs = applicationRequirements.filter(
    (r) => r.status === "confirmed",
  );
  const rejectedReqs = applicationRequirements.filter(
    (r) => r.status === "rejected",
  );
  const verifiedOfficialTemplates = systemTemplates.filter(
    (t) =>
      t.provenance_status === "verified_official" &&
      isSafeExternalHttpsUrl(t.official_source_url) &&
      Boolean(t.source_verified_at),
  );
  const starterGuidanceTemplates = systemTemplates.filter(
    (t) => !verifiedOfficialTemplates.includes(t),
  );
  const hasAuthoritativeRules =
    confirmedReqs.length > 0 || verifiedOfficialTemplates.length > 0;

  async function handleExtractRequirements(
    event: React.FormEvent<HTMLFormElement>,
  ) {
    event.preventDefault();
    setBanner(null);

    if (sourceType === "text" && guidelineText.trim().length < 20) {
      setBanner({
        variant: "error",
        message: "Paste at least 20 characters of application guideline text.",
      });
      return;
    }

    if (sourceType === "document" && !sourceDocumentId) {
      setBanner({
        variant: "error",
        message: "Upload and select a guideline document first.",
      });
      return;
    }

    setExtracting(true);
    try {
      const client = getBrowserEdgeClient();
      const res = await client.extractRequirements({
        applicationId,
        sourceType,
        ...(sourceType === "text"
          ? { guidelineText: guidelineText.trim() }
          : { documentId: sourceDocumentId }),
      });

      setBanner({
        variant: "info",
        message: `Extracted ${res.extractedRequirements.length} proposed requirement(s). Review and explicitly confirm them below before running verification.`,
      });
      setGuidelineText("");
      onRefresh();
    } catch (err) {
      setBanner({
        variant: "error",
        message: err instanceof EdgeFunctionError
          ? err.message
          : "Unable to extract requirements right now. Please try again shortly.",
      });
    } finally {
      setExtracting(false);
    }
  }

  async function handleConfirmOrReject(
    reqItem: ApplicationRequirementDto,
    decision: "confirmed" | "rejected",
  ) {
    setBanner(null);
    setSavingId(reqItem.id);
    const currentEdit = edits[reqItem.id];

    try {
      const client = getBrowserEdgeClient();
      await client.confirmRequirements({
        applicationId,
        requirements: [
          {
            id: reqItem.id,
            title: currentEdit?.title ?? reqItem.title,
            requiredDocumentType:
              currentEdit?.requiredDocumentType ??
              reqItem.required_document_type,
            ...(currentEdit !== undefined
              ? {
                isMandatory: currentEdit.isMandatory,
                validityGuidance: currentEdit.validityGuidance.trim() || null,
                obtainInstructions: currentEdit.obtainInstructions.trim(),
              }
              : {}),
            ...(reqItem.accepted_formats && reqItem.accepted_formats.length > 0
              ? { acceptedFormats: reqItem.accepted_formats }
              : {}),
            status: decision,
          },
        ],
      });
      setBanner({
        variant: decision === "confirmed" ? "success" : "info",
        message:
          decision === "confirmed"
            ? `Confirmed "${currentEdit?.title ?? reqItem.title}" for readiness verification.`
            : `Rejected "${reqItem.title}". It will be excluded from verification.`,
      });
      onRefresh();
    } catch (err) {
      setBanner({
        variant: "error",
        message: err instanceof EdgeFunctionError
          ? err.message
          : "Unable to update requirement confirmation status.",
      });
    } finally {
      setSavingId(null);
    }
  }

  return (
    <div className="space-y-6">
      {!hasAuthoritativeRules ? (
        <div
          role="status"
          className="flex items-start gap-3 rounded-xl border border-warning-border bg-warning-bg px-4 py-3 text-sm text-ink"
        >
          <AlertTriangle
            className="mt-0.5 size-4 shrink-0 text-warning"
            aria-hidden="true"
          />
          <div className="space-y-0.5">
            <p className="font-semibold text-warning">No confirmed requirements yet</p>
            <p className="text-xs text-ink-muted">
              Proposed requirements are treated as untrusted drafts and are
              ignored by verification until you explicitly confirm them.
            </p>
          </div>
        </div>
      ) : null}

      {banner ? (
        <FormStatusBanner variant={banner.variant} message={banner.message} />
      ) : null}

      <Card className="border border-border/80 bg-card/90">
        <CardHeader className="space-y-1">
          <div className="flex items-center gap-2">
            <FileSearch className="size-4 text-primary" aria-hidden="true" />
            <CardTitle className="text-base">
              Extract Requirements from Guidelines
            </CardTitle>
          </div>
          <CardDescription className="text-xs">
            Paste official application instructions or choose an uploaded
            guideline PDF. Extracted items always start as{" "}
            <strong className="font-semibold text-foreground">Proposed</strong>{" "}
            for your review.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleExtractRequirements} className="space-y-4">
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                size="xs"
                variant={sourceType === "text" ? "default" : "outline"}
                onClick={() => setSourceType("text")}
                disabled={extracting || migration0004Pending}
              >
                Paste guideline text
              </Button>
              <Button
                type="button"
                size="xs"
                variant={sourceType === "document" ? "default" : "outline"}
                onClick={() => setSourceType("document")}
                disabled={extracting || migration0004Pending}
              >
                Extract from uploaded PDF
              </Button>
            </div>

            {sourceType === "text" ? (
              <div className="space-y-1.5">
                <Label htmlFor="guideline-text-input">Guideline text</Label>
                <textarea
                  id="guideline-text-input"
                  rows={4}
                  placeholder="Paste scholarship or admission document requirements here..."
                  value={guidelineText}
                  onChange={(e) => setGuidelineText(e.target.value)}
                  disabled={extracting || migration0004Pending}
                  className="w-full rounded-lg border border-input bg-background/60 px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
                />
              </div>
            ) : (
              <div className="space-y-1.5">
                <Label htmlFor="guideline-doc-select">
                  Uploaded guideline document
                </Label>
                <select
                  id="guideline-doc-select"
                  value={sourceDocumentId}
                  onChange={(e) => setSourceDocumentId(e.target.value)}
                  disabled={
                    extracting ||
                    documents.length === 0 ||
                    migration0004Pending
                  }
                  className="h-10 w-full rounded-lg border border-input bg-background/60 px-3 text-sm text-foreground outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
                >
                  {documents.length === 0 ? (
                    <option value="">No documents uploaded yet</option>
                  ) : (
                    documents.map((d) => (
                      <option
                        key={d.id}
                        value={d.id}
                        className="bg-card text-ink"
                      >
                        {d.original_filename}
                      </option>
                    ))
                  )}
                </select>
              </div>
            )}

            <Button
              type="submit"
              size="sm"
              disabled={extracting || migration0004Pending}
            >
              {extracting
                ? "Extracting proposed rules..."
                : "Extract proposed requirements"}
            </Button>
          </form>
        </CardContent>
      </Card>

      {proposedReqs.length > 0 ? (
        <Card className="border border-amber-500/35 bg-card/90">
          <CardHeader>
            <div className="flex items-center justify-between gap-2">
              <CardTitle className="text-base">
                Proposed Requirements ({proposedReqs.length})
              </CardTitle>
              <Badge className="border-amber-500/40 bg-amber-500/15 text-amber-300">
                Requires confirmation
              </Badge>
            </div>
            <CardDescription className="text-xs">
              Review or edit each proposed rule before confirming. Unconfirmed
              items are excluded from verification.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {proposedReqs.map((reqItem) => {
              const edit = edits[reqItem.id] ?? {
                title: reqItem.title,
                requiredDocumentType: reqItem.required_document_type,
                isMandatory: reqItem.is_mandatory !== false,
                validityGuidance: reqItem.validity_guidance ?? "",
                obtainInstructions: reqItem.obtain_instructions ?? "",
              };
              const isSaving = savingId === reqItem.id;
              const acceptedFormatLabels = reqItem.accepted_formats
                ? formatAcceptedFormats(reqItem.accepted_formats)
                : [];
              return (
                <div
                  key={reqItem.id}
                  className="space-y-3 rounded-xl border border-border/80 bg-background/45 p-4"
                >
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="space-y-1">
                      <Label htmlFor={`req-title-${reqItem.id}`}>Title</Label>
                      <Input
                        id={`req-title-${reqItem.id}`}
                        value={edit.title}
                        disabled={isSaving}
                        onChange={(e) =>
                          setEdits((prev) => ({
                            ...prev,
                            [reqItem.id]: { ...edit, title: e.target.value },
                          }))
                        }
                        className="h-9 bg-background/60"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor={`req-type-${reqItem.id}`}>
                        Required document type
                      </Label>
                      <Input
                        id={`req-type-${reqItem.id}`}
                        value={edit.requiredDocumentType}
                        disabled={isSaving}
                        onChange={(e) =>
                          setEdits((prev) => ({
                            ...prev,
                            [reqItem.id]: {
                              ...edit,
                              requiredDocumentType: e.target.value,
                            },
                          }))
                        }
                        className="h-9 bg-background/60 font-mono text-xs"
                      />
                    </div>
                  </div>

                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="space-y-1">
                      <Label htmlFor={`req-validity-${reqItem.id}`}>
                        Validity guidance
                      </Label>
                      <Input
                        id={`req-validity-${reqItem.id}`}
                        value={edit.validityGuidance}
                        disabled={isSaving}
                        placeholder="Optional validity notes"
                        onChange={(e) =>
                          setEdits((prev) => ({
                            ...prev,
                            [reqItem.id]: {
                              ...edit,
                              validityGuidance: e.target.value,
                            },
                          }))
                        }
                        className="h-9 bg-background/60 text-xs"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor={`req-obtain-${reqItem.id}`}>
                        How to obtain
                      </Label>
                      <Input
                        id={`req-obtain-${reqItem.id}`}
                        value={edit.obtainInstructions}
                        disabled={isSaving}
                        placeholder="Optional instructions"
                        onChange={(e) =>
                          setEdits((prev) => ({
                            ...prev,
                            [reqItem.id]: {
                              ...edit,
                              obtainInstructions: e.target.value,
                            },
                          }))
                        }
                        className="h-9 bg-background/60 text-xs"
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
                    <label className="inline-flex items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={edit.isMandatory}
                        disabled={isSaving}
                        onChange={(e) =>
                          setEdits((prev) => ({
                            ...prev,
                            [reqItem.id]: {
                              ...edit,
                              isMandatory: e.target.checked,
                            },
                          }))
                        }
                      />
                      Mandatory document
                    </label>
                    {acceptedFormatLabels && acceptedFormatLabels.length > 0 ? (
                      <span>
                        Accepted: {acceptedFormatLabels.join(", ")}
                      </span>
                    ) : null}
                    <Badge variant="outline" className="text-[10px]">
                      {reqItem.provenance_status ?? "ai_proposed"}
                    </Badge>
                  </div>

                  {reqItem.source_reference ? (
                    <p className="text-xs italic text-muted-foreground">
                      Source excerpt: &ldquo;{reqItem.source_reference}&rdquo;
                    </p>
                  ) : null}

                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      size="xs"
                      disabled={isSaving}
                      onClick={() =>
                        void handleConfirmOrReject(reqItem, "confirmed")
                      }
                      className="gap-1"
                    >
                      <Check className="size-3" aria-hidden="true" />
                      Confirm rule
                    </Button>
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      disabled={isSaving}
                      onClick={() =>
                        void handleConfirmOrReject(reqItem, "rejected")
                      }
                      className="gap-1"
                    >
                      <X className="size-3" aria-hidden="true" />
                      Reject
                    </Button>
                  </div>
                </div>
              );
            })}
          </CardContent>
        </Card>
      ) : null}

      <Card className="border border-border/80 bg-card/90">
        <CardHeader>
          <CardTitle className="text-base">
            Confirmed Checklist Rules (
            {confirmedReqs.length + verifiedOfficialTemplates.length})
          </CardTitle>
          <CardDescription className="text-xs">
            Authoritative confirmed requirements and verified official templates
            evaluated by deterministic verification and readiness scoring.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {confirmedReqs.length === 0 &&
          verifiedOfficialTemplates.length === 0 ? (
            <p className="rounded-lg border border-border/70 bg-background/40 px-4 py-5 text-center text-sm text-muted-foreground">
              No confirmed requirements or verified official templates are
              active for this application yet.
            </p>
          ) : (
            <>
              {confirmedReqs.map((r) => {
                const isVerifiedOfficial =
                  r.provenance_status === "verified_official" &&
                  isSafeExternalHttpsUrl(r.official_source_url);
                const formatLabels = r.accepted_formats
                  ? formatAcceptedFormats(r.accepted_formats)
                  : [];
                return (
                  <div
                    key={r.id}
                    className="flex flex-wrap items-start justify-between gap-2 rounded-lg border border-border/70 bg-background/45 px-4 py-3"
                  >
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <CheckCircle2
                          className="size-4 text-emerald-400"
                          aria-hidden="true"
                        />
                        <span className="text-sm font-medium">{r.title}</span>
                        <Badge variant="outline" className="text-[10px]">
                          {r.is_mandatory === false ? "Optional" : "Mandatory"}
                        </Badge>
                      </div>
                      <p className="text-xs text-muted-foreground">
                        Required:{" "}
                        {formatDocumentTypeLabel(r.required_document_type)}
                        {formatLabels.length > 0
                          ? ` · Formats: ${formatLabels.join(", ")}`
                          : ""}
                        {r.validity_guidance ? ` · ${r.validity_guidance}` : ""}
                      </p>
                      {r.obtain_instructions ? (
                        <p className="text-xs text-muted-foreground">
                          How to obtain: {r.obtain_instructions}
                        </p>
                      ) : null}
                      {isVerifiedOfficial && r.official_source_url ? (
                        <a
                          href={r.official_source_url}
                          target="_blank"
                          rel="noreferrer noopener"
                          className="text-xs text-electric hover:underline"
                        >
                          Verified official source
                        </a>
                      ) : null}
                    </div>
                    <Badge className="border-emerald-500/35 bg-emerald-500/15 text-emerald-300">
                      {isVerifiedOfficial
                        ? "Verified Official"
                        : "User Confirmed"}
                    </Badge>
                  </div>
                );
              })}
              {verifiedOfficialTemplates.map((tpl) => {
                const formatLabels = tpl.accepted_formats
                  ? formatAcceptedFormats(tpl.accepted_formats)
                  : [];
                return (
                  <div
                    key={tpl.id}
                    className="flex flex-wrap items-start justify-between gap-2 rounded-lg border border-border/70 bg-background/45 px-4 py-3"
                  >
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-medium">{tpl.title}</span>
                        <Badge variant="outline" className="text-[10px]">
                          {tpl.is_mandatory === false
                            ? "Optional"
                            : "Mandatory"}
                        </Badge>
                      </div>
                      <p className="text-xs text-muted-foreground">
                        Required:{" "}
                        {formatDocumentTypeLabel(tpl.required_document_type)}
                        {formatLabels.length > 0
                          ? ` · Formats: ${formatLabels.join(", ")}`
                          : ""}
                        {tpl.validity_guidance
                          ? ` · ${tpl.validity_guidance}`
                          : ""}
                      </p>
                      {tpl.obtain_instructions ? (
                        <p className="text-xs text-muted-foreground">
                          How to obtain: {tpl.obtain_instructions}
                        </p>
                      ) : null}
                      {tpl.official_source_url &&
                      isSafeExternalHttpsUrl(tpl.official_source_url) ? (
                        <a
                          href={tpl.official_source_url}
                          target="_blank"
                          rel="noreferrer noopener"
                          className="text-xs text-electric hover:underline"
                        >
                          Verified official source
                        </a>
                      ) : null}
                    </div>
                    <Badge variant="default">Verified Official</Badge>
                  </div>
                );
              })}
            </>
          )}

          {rejectedReqs.length > 0 ? (
            <p className="pt-1 text-xs text-muted-foreground">
              {rejectedReqs.length} rejected draft requirement(s) excluded.
            </p>
          ) : null}
        </CardContent>
      </Card>

      {starterGuidanceTemplates.length > 0 ? (
        <Card className="border border-border/70 bg-card/70">
          <CardHeader>
            <CardTitle className="text-base">
              Unverified Starter Guidance ({starterGuidanceTemplates.length})
            </CardTitle>
            <CardDescription className="text-xs">
              General reference items only. These are not confirmed requirements
              and are excluded from deterministic verification and readiness
              scoring.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {starterGuidanceTemplates.map((tpl) => {
              const formatLabels = tpl.accepted_formats
                ? formatAcceptedFormats(tpl.accepted_formats)
                : [];
              return (
                <div
                  key={tpl.id}
                  className="flex flex-wrap items-start justify-between gap-2 rounded-lg border border-border/70 bg-background/40 px-4 py-3"
                >
                  <div className="space-y-0.5">
                    <span className="text-sm font-medium">{tpl.title}</span>
                    <p className="text-xs text-muted-foreground">
                      Suggested document:{" "}
                      {formatDocumentTypeLabel(tpl.required_document_type)}
                      {formatLabels.length > 0
                        ? ` · Formats: ${formatLabels.join(", ")}`
                        : ""}
                      {tpl.validity_guidance
                        ? ` · ${tpl.validity_guidance}`
                        : ""}
                    </p>
                    {tpl.obtain_instructions ? (
                      <p className="text-xs text-muted-foreground">
                        How to obtain: {tpl.obtain_instructions}
                      </p>
                    ) : null}
                  </div>
                  <Badge variant="secondary">Starter Guidance (Unverified)</Badge>
                </div>
              );
            })}
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
