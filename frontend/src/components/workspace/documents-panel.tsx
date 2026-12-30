"use client";

import {
  FileText,
  RefreshCw,
  Sparkles,
  Trash2,
  UploadCloud,
} from "lucide-react";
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
import { getBrowserEdgeClient } from "@/lib/api/browser-edge-client";
import {
  formatDocumentTypeLabel,
  formatFileSize,
  validateDocumentFileForUpload,
} from "@/lib/workspace/document-helpers";
import { formatDocumentActionError } from "@/lib/workspace/readiness-helpers";
import { isDocumentDeleting } from "@/lib/workspace/security-guards";
import type { WorkspaceDocumentSummary } from "@/lib/workspace/server-queries";
import { uploadDocumentDirectToStorage } from "@/lib/workspace/storage-upload";

interface DocumentsPanelProps {
  applicationId: string;
  documents: WorkspaceDocumentSummary[];
  onRefresh: () => void;
  onApplicationStatusChanged?: () => void;
}

const UPLOAD_PROGRESS_PCT: Record<string, number> = {
  validating: 20,
  uploading_storage: 65,
  saving_metadata: 90,
};

export function DocumentsPanel({
  applicationId,
  documents,
  onRefresh,
  onApplicationStatusChanged,
}: DocumentsPanelProps) {
  const fileInputRef = React.useRef<HTMLInputElement>(null);
  const replaceInputRef = React.useRef<HTMLInputElement>(null);

  const [dragActive, setDragActive] = React.useState(false);
  const [uploadStage, setUploadStage] = React.useState<string | null>(null);
  const [replacingDocId, setReplacingDocId] = React.useState<string | null>(
    null,
  );
  const [busyDocId, setBusyDocId] = React.useState<string | null>(null);
  const [banner, setBanner] = React.useState<{
    variant: "error" | "success" | "info";
    message: string;
  } | null>(null);

  async function handleUploadFiles(fileList: FileList | null) {
    if (!fileList || fileList.length === 0) {
      return;
    }

    const file = fileList[0];
    setBanner(null);

    const validation = validateDocumentFileForUpload({
      name: file.name,
      type: file.type,
      size: file.size,
    });
    if (!validation.valid) {
      setBanner({
        variant: "error",
        message: validation.error ?? "Invalid file.",
      });
      return;
    }

    try {
      await uploadDocumentDirectToStorage({
        applicationId,
        file,
        onStageChange: (stage) => setUploadStage(stage),
      });
      setBanner({
        variant: "success",
        message:
          `Uploaded "${file.name}" privately. Run Classify, Extract, or Readiness Analysis next.`,
      });
      onRefresh();
    } catch (err) {
      setBanner({
        variant: "error",
        message: err instanceof Error
          ? err.message
          : "Upload failed. Please try again.",
      });
    } finally {
      setUploadStage(null);
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
    }
  }

  async function handleClassifyOrExtract(
    documentId: string,
    mode: "classify" | "extract",
  ) {
    setBanner(null);
    setBusyDocId(documentId);
    try {
      const client = getBrowserEdgeClient();
      if (mode === "classify") {
        const res = await client.classifyDocument(documentId);
        setBanner({
          variant: "success",
          message: `Classified as ${formatDocumentTypeLabel(res.documentType)} (quality: ${res.quality.status}).`,
        });
      } else {
        const res = await client.extractDocument(documentId);
        setBanner({
          variant: "success",
          message: `Extracted ${formatDocumentTypeLabel(res.documentType)} fields (status: ${res.processingStatus}).`,
        });
      }
      onRefresh();
    } catch (err) {
      const mapped = formatDocumentActionError(err, mode);
      setBanner({
        variant: "error",
        message: `${mapped.title}: ${mapped.message}`,
      });
    } finally {
      setBusyDocId(null);
    }
  }

  async function handleDelete(documentId: string, filename: string) {
    setBanner(null);
    setBusyDocId(documentId);
    try {
      const client = getBrowserEdgeClient();
      await client.deleteDocument(documentId);
      setBanner({
        variant: "info",
        message: `Removed "${filename}" and marked prior verification runs stale.`,
      });
      onRefresh();
      onApplicationStatusChanged?.();
    } catch (err) {
      const mapped = formatDocumentActionError(err, "delete");
      setBanner({
        variant: "error",
        message: `${mapped.title}: ${mapped.message}`,
      });
    } finally {
      setBusyDocId(null);
    }
  }

  async function handleReplaceFileSelected(
    event: React.ChangeEvent<HTMLInputElement>,
  ) {
    const file = event.target.files?.[0];
    const oldDocumentId = replacingDocId;
    if (!file || !oldDocumentId) {
      return;
    }

    setBanner(null);
    setBusyDocId(oldDocumentId);

    try {
      const uploadedNew = await uploadDocumentDirectToStorage({
        applicationId,
        file,
        onStageChange: (stage) => setUploadStage(stage),
      });

      const client = getBrowserEdgeClient();
      await client.replaceDocument({
        oldDocumentId,
        newDocumentId: uploadedNew.id,
      });

      setBanner({
        variant: "success",
        message:
          `Replaced document with "${file.name}". Prior verification runs were marked stale—run Revalidate to update readiness.`,
      });
      onRefresh();
      onApplicationStatusChanged?.();
    } catch (err) {
      const mapped = formatDocumentActionError(err, "replace");
      setBanner({
        variant: "error",
        message: `${mapped.title}: ${mapped.message}`,
      });
    } finally {
      setUploadStage(null);
      setBusyDocId(null);
      setReplacingDocId(null);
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

      <Card className="border border-border/80 bg-card/90">
        <CardHeader className="space-y-1">
          <CardTitle className="text-base">
            Upload to Private Storage
          </CardTitle>
          <CardDescription className="text-xs">
            PDF, JPEG, PNG, or WebP. Files upload directly to your private
            bucket (<code className="font-mono text-[11px]">application-documents</code>,
            50 MiB bucket max; <strong className="font-semibold text-foreground">15 MiB max</strong>{" "}
            for AI extraction).
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div
            role="region"
            aria-label="Document upload dropzone"
            onDragOver={(e) => {
              e.preventDefault();
              setDragActive(true);
            }}
            onDragLeave={() => setDragActive(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragActive(false);
              void handleUploadFiles(e.dataTransfer.files);
            }}
            className={`flex flex-col items-center justify-center gap-3 rounded-xl border-2 border-dashed px-6 py-8 text-center transition-colors ${
              dragActive
                ? "border-primary bg-primary/10"
                : "border-border/80 bg-background/40 hover:border-primary/50"
            }`}
          >
            <span className="flex size-10 items-center justify-center rounded-full border border-primary/30 bg-primary/15 text-primary">
              <UploadCloud className="size-5" aria-hidden="true" />
            </span>
            <div className="space-y-1">
              <p className="text-sm font-medium text-foreground">
                Drag and drop a document here, or choose a file
              </p>
              <p className="text-xs text-muted-foreground">
                Accepted: PDF, JPG, PNG, WebP · Up to 15 MiB for Edge analysis
              </p>
            </div>
            <input
              ref={fileInputRef}
              type="file"
              accept="application/pdf,image/jpeg,image/png,image/webp,.pdf,.jpg,.jpeg,.png,.webp"
              className="sr-only"
              onChange={(e) => void handleUploadFiles(e.target.files)}
              disabled={uploadStage !== null}
            />
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={uploadStage !== null}
              onClick={() => fileInputRef.current?.click()}
            >
              Select file
            </Button>
          </div>

          {uploadStage ? (
            <div className="space-y-1.5" role="status">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>
                  {uploadStage === "validating"
                    ? "Validating file..."
                    : uploadStage === "uploading_storage"
                      ? "Uploading to private Storage..."
                      : "Registering document record..."}
                </span>
                <span>{UPLOAD_PROGRESS_PCT[uploadStage] ?? 50}%</span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-secondary">
                <div
                  className="h-full bg-primary transition-all duration-300"
                  style={{ width: `${UPLOAD_PROGRESS_PCT[uploadStage] ?? 50}%` }}
                />
              </div>
            </div>
          ) : null}

          <input
            ref={replaceInputRef}
            type="file"
            accept="application/pdf,image/jpeg,image/png,image/webp,.pdf,.jpg,.jpeg,.png,.webp"
            className="sr-only"
            onChange={(e) => void handleReplaceFileSelected(e)}
          />
        </CardContent>
      </Card>

      <Card className="border border-border/80 bg-card/90">
        <CardHeader>
          <CardTitle className="text-base">
            Uploaded Documents ({documents.length})
          </CardTitle>
          <CardDescription className="text-xs">
            Classify, extract structured fields, replace outdated files, or
            delete documents cleanly.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {documents.length === 0 ? (
            <p className="rounded-lg border border-border/70 bg-background/40 px-4 py-6 text-center text-sm text-muted-foreground">
              No documents uploaded yet. Upload your first document above to
              begin.
            </p>
          ) : (
            <div className="space-y-3">
              {documents.map((doc) => {
                const isBusy = busyDocId === doc.id;
                const isDeleting = isDocumentDeleting(doc);
                const qualityStatus = doc.latest_extraction?.quality_status;
                return (
                  <div
                    key={doc.id}
                    className="flex flex-col gap-3 rounded-xl border border-border/75 bg-background/45 p-4 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <FileText
                          className="size-4 shrink-0 text-primary"
                          aria-hidden="true"
                        />
                        <span className="truncate text-sm font-medium text-foreground">
                          {doc.original_filename}
                        </span>
                        <Badge variant="secondary">
                          {formatDocumentTypeLabel(doc.document_type)}
                        </Badge>
                        <Badge variant="outline" className="capitalize">
                          {doc.processing_status.replace(/_/g, " ")}
                        </Badge>
                        {qualityStatus && qualityStatus !== "ok" ? (
                          <Badge className="border-amber-500/40 bg-amber-500/15 text-amber-300">
                            {qualityStatus === "unreadable"
                              ? "Unreadable"
                              : "Low Quality"}
                          </Badge>
                        ) : null}
                      </div>

                      <p className="text-xs text-muted-foreground">
                        {doc.mime_type} · {formatFileSize(doc.file_size)} ·
                        Uploaded{" "}
                        {new Date(doc.uploaded_at).toLocaleDateString("en-US", {
                          month: "short",
                          day: "numeric",
                          year: "numeric",
                        })}
                      </p>

                      {doc.latest_extraction?.quality_issues &&
                        doc.latest_extraction.quality_issues.length > 0 ? (
                          <p className="text-xs text-amber-300">
                            Quality notes:{" "}
                            {doc.latest_extraction.quality_issues.join("; ")}
                          </p>
                        ) : null}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        type="button"
                        size="xs"
                        variant="outline"
                        disabled={isBusy || isDeleting}
                        onClick={() =>
                          void handleClassifyOrExtract(doc.id, "classify")
                        }
                      >
                        Classify
                      </Button>
                      <Button
                        type="button"
                        size="xs"
                        variant="secondary"
                        disabled={isBusy || isDeleting}
                        onClick={() =>
                          void handleClassifyOrExtract(doc.id, "extract")
                        }
                        className="gap-1"
                      >
                        <Sparkles className="size-3" aria-hidden="true" />
                        Extract
                      </Button>
                      <Button
                        type="button"
                        size="xs"
                        variant="outline"
                        disabled={isBusy || isDeleting}
                        onClick={() => {
                          setReplacingDocId(doc.id);
                          replaceInputRef.current?.click();
                        }}
                        className="gap-1"
                      >
                        <RefreshCw className="size-3" aria-hidden="true" />
                        Replace
                      </Button>
                      <Button
                        type="button"
                        size="xs"
                        variant="destructive"
                        disabled={isBusy}
                        onClick={() =>
                          void handleDelete(doc.id, doc.original_filename)
                        }
                        aria-label={
                          isDeleting
                            ? `Retry delete ${doc.original_filename}`
                            : `Delete ${doc.original_filename}`
                        }
                        className="gap-1"
                      >
                        <Trash2 className="size-3" aria-hidden="true" />
                        {isDeleting ? "Retry delete" : "Delete"}
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
