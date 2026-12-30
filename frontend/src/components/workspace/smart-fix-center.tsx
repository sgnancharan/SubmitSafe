"use client";

import { RefreshCw, Wrench } from "lucide-react";
import * as React from "react";
import { FormStatusBanner } from "@/components/auth/form-feedback";
import {
  ReviewStatusBadge,
  SeverityBadge,
} from "@/components/workspace/status-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { getBrowserEdgeClient } from "@/lib/api/browser-edge-client";
import {
  EdgeFunctionError,
  type UserReviewStatus,
  type VerificationFindingDto,
} from "@/lib/api/edge-client";
import {
  canManuallyResolveFinding,
  FINDING_CATEGORY_LABELS,
  groupFindingsBySeverity,
  SEVERITY_ORDER,
} from "@/lib/workspace/findings-helpers";
import { uploadDocumentDirectToStorage } from "@/lib/workspace/storage-upload";

interface SmartFixCenterProps {
  applicationId: string;
  findings: VerificationFindingDto[];
  hasConfirmedRequirements: boolean;
  onRefresh: () => void;
}

export function SmartFixCenter({
  applicationId,
  findings,
  hasConfirmedRequirements,
  onRefresh,
}: SmartFixCenterProps) {
  const replaceInputRef = React.useRef<HTMLInputElement>(null);
  const [targetDocId, setTargetDocId] = React.useState<string | null>(null);
  const [busyFindingId, setBusyFindingId] = React.useState<string | null>(null);
  const [revalidating, setRevalidating] = React.useState(false);
  const [banner, setBanner] = React.useState<{
    variant: "error" | "success" | "info";
    message: string;
  } | null>(null);

  const grouped = groupFindingsBySeverity(findings);

  async function handleReviewStatus(
    finding: VerificationFindingDto,
    nextStatus: UserReviewStatus,
    confirmManualResolution = false,
  ) {
    setBanner(null);
    setBusyFindingId(finding.id);

    try {
      const client = getBrowserEdgeClient();
      await client.reviewFinding({
        findingId: finding.id,
        userReviewStatus: nextStatus,
        ...(confirmManualResolution ? { confirmManualResolution: true } : {}),
      });
      setBanner({
        variant: "success",
        message: `Updated finding review status to "${nextStatus}".`,
      });
      onRefresh();
    } catch (err) {
      setBanner({
        variant: "error",
        message: err instanceof EdgeFunctionError
          ? err.message
          : "Unable to update finding review status.",
      });
    } finally {
      setBusyFindingId(null);
    }
  }

  async function handleRevalidate() {
    if (revalidating) {
      return;
    }
    setBanner(null);
    setRevalidating(true);
    try {
      const client = getBrowserEdgeClient();
      await client.revalidateApplication({
        applicationId,
        invalidationReason: "manual",
      });
      setBanner({
        variant: "success",
        message: "Revalidation complete. Updated findings and score recorded.",
      });
      onRefresh();
    } catch (err) {
      setErrorMessage(err);
    } finally {
      setRevalidating(false);
    }
  }

  function setErrorMessage(err: unknown) {
    setBanner({
      variant: "error",
      message: err instanceof EdgeFunctionError
        ? err.message
        : err instanceof Error
          ? err.message
          : "Operation failed.",
    });
  }

  async function handleReplaceFile(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    const oldDocId = targetDocId;
    if (!file || !oldDocId) {
      return;
    }

    setBanner(null);
    setRevalidating(true);
    try {
      const uploadedNew = await uploadDocumentDirectToStorage({
        applicationId,
        file,
      });
      const client = getBrowserEdgeClient();
      await client.replaceDocument({
        oldDocumentId: oldDocId,
        newDocumentId: uploadedNew.id,
      });
      await client.revalidateApplication({
        applicationId,
        invalidationReason: "document_replaced",
      });
      setBanner({
        variant: "success",
        message:
          `Replaced document with "${file.name}" and revalidated your application.`,
      });
      onRefresh();
    } catch (err) {
      setErrorMessage(err);
    } finally {
      setRevalidating(false);
      setTargetDocId(null);
      if (replaceInputRef.current) {
        replaceInputRef.current.value = "";
      }
    }
  }

  return (
    <div className="space-y-6">
      {banner ? (
        <FormStatusBanner variant={banner.variant} message={banner.message} />
      ) : null}

      <input
        ref={replaceInputRef}
        type="file"
        accept="application/pdf,image/jpeg,image/png,image/webp,.pdf,.jpg,.jpeg,.png,.webp"
        className="sr-only"
        onChange={(e) => void handleReplaceFile(e)}
      />

      <Card className="border border-border/80 bg-card/90">
        <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Wrench className="size-4 text-primary" aria-hidden="true" />
              <CardTitle className="text-base">Smart Fix Center</CardTitle>
            </div>
            <CardDescription className="text-xs">
              Findings grouped by severity. Error and critical issues require
              document fixes and revalidation before resolution.
            </CardDescription>
          </div>

          <Button
            type="button"
            size="sm"
            variant="secondary"
            disabled={revalidating || !hasConfirmedRequirements}
            onClick={() => void handleRevalidate()}
            className="gap-1.5"
          >
            <RefreshCw className="size-3.5" aria-hidden="true" />
            {revalidating ? "Revalidating..." : "Revalidate Application"}
          </Button>
        </CardHeader>

        <CardContent className="space-y-6">
          {findings.length === 0 ? (
            <p className="rounded-lg border border-border/70 bg-background/40 px-4 py-6 text-center text-sm text-muted-foreground">
              No active findings to fix. Run Readiness Analysis after uploading
              documents to inspect actionable issues here.
            </p>
          ) : (
            SEVERITY_ORDER.map((severity) => {
              const items = grouped[severity];
              if (items.length === 0) {
                return null;
              }

              return (
                <section key={severity} className="space-y-3">
                  <div className="flex items-center gap-2">
                    <SeverityBadge severity={severity} />
                    <span className="text-xs font-medium text-muted-foreground">
                      {items.length} issue(s)
                    </span>
                  </div>

                  <div className="space-y-3">
                    {items.map((finding) => {
                      const isBusy =
                        busyFindingId === finding.id || revalidating;
                      const manualResolveAllowed =
                        canManuallyResolveFinding(finding);

                      return (
                        <div
                          key={finding.id}
                          className="space-y-3 rounded-xl border border-border/75 bg-background/45 p-4"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <Badge variant="outline">
                              {FINDING_CATEGORY_LABELS[finding.finding_type] ??
                                finding.finding_type}
                            </Badge>
                            <ReviewStatusBadge
                              status={finding.user_review_status}
                            />
                          </div>

                          <p className="text-sm font-medium text-foreground">
                            {finding.description}
                          </p>

                          {finding.suggested_action ? (
                            <p className="rounded-lg border border-primary/25 bg-primary/10 px-3 py-2 text-xs leading-relaxed text-blue-100">
                              Recommended action: {finding.suggested_action}
                            </p>
                          ) : null}

                          {finding.severity === "error" ||
                            finding.severity === "critical" ? (
                              <p className="text-[11px] text-muted-foreground">
                                Error and critical findings remain unresolved
                                until a new revalidation run confirms the fix.
                              </p>
                            ) : null}

                          <div className="flex flex-wrap items-center gap-2">
                            {finding.document_id ? (
                              <Button
                                type="button"
                                size="xs"
                                disabled={isBusy}
                                onClick={() => {
                                  setTargetDocId(finding.document_id);
                                  replaceInputRef.current?.click();
                                }}
                                className="gap-1"
                              >
                                <RefreshCw
                                  className="size-3"
                                  aria-hidden="true"
                                />
                                Replace Document &amp; Revalidate
                              </Button>
                            ) : null}

                            {finding.user_review_status !== "acknowledged" ? (
                              <Button
                                type="button"
                                size="xs"
                                variant="secondary"
                                disabled={isBusy}
                                onClick={() =>
                                  void handleReviewStatus(
                                    finding,
                                    "acknowledged",
                                  )
                                }
                              >
                                Acknowledge
                              </Button>
                            ) : null}

                            {finding.user_review_status !== "dismissed" ? (
                              <Button
                                type="button"
                                size="xs"
                                variant="outline"
                                disabled={isBusy}
                                onClick={() =>
                                  void handleReviewStatus(finding, "dismissed")
                                }
                              >
                                Dismiss
                              </Button>
                            ) : null}

                            {finding.user_review_status !== "pending" ? (
                              <Button
                                type="button"
                                size="xs"
                                variant="ghost"
                                disabled={isBusy}
                                onClick={() =>
                                  void handleReviewStatus(finding, "pending")
                                }
                              >
                                Reopen
                              </Button>
                            ) : null}

                            {manualResolveAllowed ? (
                              <Button
                                type="button"
                                size="xs"
                                variant="outline"
                                disabled={isBusy}
                                onClick={() =>
                                  void handleReviewStatus(
                                    finding,
                                    "resolved",
                                    true,
                                  )
                                }
                              >
                                Mark Resolved
                              </Button>
                            ) : null}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>
              );
            })
          )}
        </CardContent>
      </Card>
    </div>
  );
}
