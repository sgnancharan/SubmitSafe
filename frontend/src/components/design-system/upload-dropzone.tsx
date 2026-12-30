"use client";

import { AlertCircle, CheckCircle2, UploadCloud } from "lucide-react";
import * as React from "react";
import { cn } from "cn";
import {
  formatFileSize,
  validateDocumentFileForUpload,
} from "@/lib/workspace/document-helpers";

/**
 * Reusable Electric Porcelain drag-and-drop upload surface.
 * In design-system preview mode, validates files purely client-side using
 * `validateDocumentFileForUpload` without uploading to Storage.
 */
export function UploadDropzone({
  hint = "PDF, JPEG, PNG, or WebP · Max 15 MiB for AI extraction (50 MiB bucket cap)",
  onFileValidated,
  className,
}: {
  hint?: string;
  onFileValidated?: (file: File) => void;
  className?: string;
}) {
  const inputRef = React.useRef<HTMLInputElement>(null);
  const [dragActive, setDragActive] = React.useState(false);
  const [feedback, setFeedback] = React.useState<{
    kind: "ok" | "err";
    text: string;
  } | null>(null);

  function inspectFile(file: File | undefined) {
    if (!file) {
      return;
    }
    const result = validateDocumentFileForUpload({
      name: file.name,
      type: file.type,
      size: file.size,
    });
    if (!result.valid) {
      setFeedback({
        kind: "err",
        text: result.error ?? "File failed validation.",
      });
      return;
    }
    setFeedback({
      kind: "ok",
      text: `Validated locally: "${file.name}" (${formatFileSize(file.size)}) — preview only, not uploaded.`,
    });
    onFileValidated?.(file);
  }

  return (
    <div className={cn("space-y-2.5", className)}>
      <div
        role="region"
        aria-label="Document upload preview dropzone"
        onDragOver={(e) => {
          e.preventDefault();
          setDragActive(true);
        }}
        onDragLeave={() => setDragActive(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragActive(false);
          inspectFile(e.dataTransfer.files?.[0]);
        }}
        className={cn(
          "flex flex-col items-center justify-center gap-2.5 rounded-xl border border-dashed px-6 py-8 text-center ss-transition",
          dragActive
            ? "border-electric bg-electric-wash"
            : "border-rule-strong bg-card hover:border-electric/60",
        )}
      >
        <span className="grid size-10 place-items-center rounded-lg border border-electric-tint bg-electric-wash text-electric">
          <UploadCloud className="size-5" aria-hidden="true" />
        </span>
        <div className="space-y-1">
          <p className="text-sm font-semibold text-ink">
            Drop a document here, or browse from your device
          </p>
          <p className="font-mono text-[11px] text-ink-subtle">{hint}</p>
        </div>
        <input
          ref={inputRef}
          type="file"
          accept="application/pdf,image/jpeg,image/png,image/webp,.pdf,.jpg,.jpeg,.png,.webp"
          className="sr-only"
          onChange={(e) => {
            inspectFile(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          className="mt-1 inline-flex h-8 items-center rounded-lg border border-rule-strong bg-porcelain px-3.5 text-xs font-semibold text-ink ss-transition hover:border-ink hover:bg-porcelain-recessed"
        >
          Choose file to validate
        </button>
      </div>

      {feedback ? (
        <div
          role={feedback.kind === "err" ? "alert" : "status"}
          className={cn(
            "flex items-start gap-2 rounded-lg border px-3 py-2 text-xs",
            feedback.kind === "ok"
              ? "border-success-border bg-success-bg text-success"
              : "border-error-border bg-error-bg text-error",
          )}
        >
          {feedback.kind === "ok" ? (
            <CheckCircle2 className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
          ) : (
            <AlertCircle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
          )}
          <span>{feedback.text}</span>
        </div>
      ) : null}
    </div>
  );
}
