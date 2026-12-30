export const STORAGE_BUCKET_MAX_BYTES = 52_428_800; // 50 MiB (bucket limit)
export const EDGE_PROCESSING_MAX_BYTES = 15 * 1024 * 1024; // 15 MiB (Edge processing ceiling)

export const ALLOWED_DOCUMENT_MIME_TYPES = [
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
] as const;

export type AllowedDocumentMimeType =
  (typeof ALLOWED_DOCUMENT_MIME_TYPES)[number];

const ALLOWED_MIME_SET = new Set<string>(ALLOWED_DOCUMENT_MIME_TYPES);

export interface UploadableFileMeta {
  name: string;
  type: string;
  size: number;
}

export interface FileValidationResult {
  valid: boolean;
  error?: string;
}

/**
 * Validates file type and size before uploading directly to private Storage.
 * Enforces the 15 MiB Edge processing limit while documenting the 50 MiB bucket cap.
 */
export function validateDocumentFileForUpload(
  file: UploadableFileMeta,
): FileValidationResult {
  if (!file.name || file.name.trim().length === 0) {
    return { valid: false, error: "Selected file has an invalid filename." };
  }

  const normalizedMime = file.type.trim().toLowerCase();
  if (!ALLOWED_MIME_SET.has(normalizedMime)) {
    return {
      valid: false,
      error:
        "Unsupported file type. Upload a PDF, JPEG, PNG, or WebP document.",
    };
  }

  if (!Number.isFinite(file.size) || file.size <= 0) {
    return { valid: false, error: "Selected file is empty." };
  }

  if (file.size > STORAGE_BUCKET_MAX_BYTES) {
    return {
      valid: false,
      error: "File exceeds the 50 MiB private Storage bucket maximum.",
    };
  }

  if (file.size > EDGE_PROCESSING_MAX_BYTES) {
    return {
      valid: false,
      error:
        "File exceeds the 15 MiB Edge processing limit (bucket allows up to 50 MiB). Compress or split the file before uploading.",
    };
  }

  return { valid: true };
}

/**
 * Produces a safe single-segment filename free of traversal characters (`..`, `/`, `\`).
 */
export function sanitizeStorageFilename(rawFilename: string): string {
  const base = rawFilename
    .split(/[/\\]/)
    .pop()
    ?.replace(/\.\.+/g, ".")
    .replace(/[^a-zA-Z0-9._-]/g, "_")
    .replace(/^[._]+|[._]+$/g, "") ?? "";

  const truncated = base.slice(0, 140);
  return truncated.length > 0 ? truncated : "document";
}

/**
 * Builds the canonical 3-segment private Storage object path:
 *   {user_id}/{application_id}/{uniquePrefix}-{sanitizedFilename}
 */
export function buildPrivateStoragePath(
  userId: string,
  applicationId: string,
  rawFilename: string,
  uniquePrefix: string,
): string {
  const cleanUser = userId.trim();
  const cleanApp = applicationId.trim();
  const cleanPrefix = uniquePrefix.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 40) ||
    "doc";
  const safeName = sanitizeStorageFilename(rawFilename);
  return `${cleanUser}/${cleanApp}/${cleanPrefix}-${safeName}`;
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return "0 B";
  }
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatDocumentTypeLabel(rawType: string): string {
  const clean = rawType.trim();
  if (!clean || clean === "unknown") {
    return "Unclassified";
  }
  return clean
    .split("_")
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}
