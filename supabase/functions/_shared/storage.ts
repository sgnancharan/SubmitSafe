import type { SupabaseClient } from "@supabase/supabase-js";

export const APPLICATION_DOCUMENTS_BUCKET = "application-documents";

/**
 * Bounded file size ceiling for Edge Function processing to respect the
 * 256 MB memory limit and 150s gateway timeout.
 */
export const MAX_EDGE_PROCESSABLE_BYTES = 15 * 1024 * 1024; // 15 MiB

/**
 * Maximum size eligible for inline base64 fallback if streaming fails.
 */
export const INLINE_FALLBACK_MAX_BYTES = 8 * 1024 * 1024; // 8 MiB

export interface StorageStreamHandle {
  stream: ReadableStream<Uint8Array>;
  contentLength: number;
  contentType: string;
}

export type StorageDeleteStatus =
  | "deleted"
  | "already_missing"
  | "failed";

/**
 * Creates a short-lived signed URL using the caller's RLS-scoped client.
 * Never log the returned URL.
 */
export async function createSignedDocumentUrl(
  supabase: SupabaseClient,
  storagePath: string,
  expiresInSeconds = 60,
): Promise<string> {
  const { data, error } = await supabase.storage
    .from(APPLICATION_DOCUMENTS_BUCKET)
    .createSignedUrl(storagePath, expiresInSeconds);

  if (error || !data?.signedUrl) {
    throw new Error("Unable to generate signed download URL for document.");
  }

  return data.signedUrl;
}

/**
 * Opens a readable stream for a private Storage object without buffering
 * the entire file in V8 memory upfront.
 */
export async function openStorageStream(
  signedUrl: string,
  expectedBytes: number,
  expectedMimeType: string,
  fetchFn: typeof fetch = fetch,
): Promise<StorageStreamHandle> {
  const response = await fetchFn(signedUrl, { method: "GET" });
  if (!response.ok || !response.body) {
    throw new Error(
      `Storage download failed with HTTP ${response.status}.`,
    );
  }

  const headerLength = response.headers.get("Content-Length");
  const parsedLength = headerLength
    ? Number.parseInt(headerLength, 10)
    : expectedBytes;
  const contentLength = Number.isFinite(parsedLength) && parsedLength > 0
    ? parsedLength
    : expectedBytes;

  if (contentLength > MAX_EDGE_PROCESSABLE_BYTES) {
    await response.body.cancel().catch(() => {});
    throw new Error("FILE_TOO_LARGE_FOR_EDGE_PROCESSING");
  }

  const contentType = response.headers.get("Content-Type") || expectedMimeType;
  return {
    stream: response.body,
    contentLength,
    contentType,
  };
}

function isNotFoundError(
  err: { message?: string; statusCode?: string | number },
): boolean {
  const status = String(err.statusCode ?? "");
  const msg = (err.message ?? "").toLowerCase();
  return status === "404" || msg.includes("not found") ||
    msg.includes("no such");
}

/**
 * Idempotently removes a private Storage object with bounded retries.
 * Treats missing objects (404) as `already_missing` so retries are safe.
 */
export async function deleteStorageObjectIdempotent(
  supabase: SupabaseClient,
  storagePath: string,
  maxAttempts = 3,
): Promise<StorageDeleteStatus> {
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const { error } = await supabase.storage
        .from(APPLICATION_DOCUMENTS_BUCKET)
        .remove([storagePath]);

      if (!error) {
        return "deleted";
      }

      if (isNotFoundError(error)) {
        return "already_missing";
      }
    } catch {
      // Retry transient network errors below.
    }

    if (attempt < maxAttempts) {
      await new Promise((resolve) => setTimeout(resolve, 150 * attempt));
    }
  }

  return "failed";
}
