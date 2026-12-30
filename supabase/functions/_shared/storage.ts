import type { SupabaseClient } from "@supabase/supabase-js";
import { getRequiredEnv } from "./env.ts";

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

/**
 * Bounded timeout per Storage HTTP DELETE attempt. Note that client-side
 * AbortSignal cancels the client socket/wait only; it cannot guarantee the
 * Storage server aborted an already-received DELETE.
 */
export const DEFAULT_STORAGE_DELETE_TIMEOUT_MS = 10_000;

export interface StorageStreamHandle {
  stream: ReadableStream<Uint8Array>;
  contentLength: number;
  contentType: string;
}

export type StorageDeleteStatus =
  | "deleted"
  | "already_missing"
  | "failed"
  | "ambiguous"
  | "lock_lost";

export interface StorageDeleteOptions {
  timeoutMs?: number;
  retryBackoffMs?: number;
  /**
   * Optional ownership/lease renewal hook invoked before retry attempts 2..N.
   * Returning false (or throwing) stops retrying immediately with `"lock_lost"`.
   */
  beforeRetry?: () => Promise<boolean>;
  /**
   * Direct REST auth context enabling real `AbortSignal` propagation to `fetch`.
   */
  supabaseUrl?: string;
  anonKey?: string;
  accessToken?: string;
  fetchFn?: typeof fetch;
}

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

const MAX_SIGNATURE_BYTES = 12;

/**
 * Checks whether the leading bytes match the declared supported MIME type:
 * - PDF:  `%PDF-` (25 50 44 46 2D)
 * - JPEG: `FF D8 FF`
 * - PNG:  `89 50 4E 47 0D 0A 1A 0A`
 * - WebP: `RIFF` (0..3) + `WEBP` (8..11)
 */
export function matchesDocumentMagicBytes(
  header: Uint8Array,
  declaredMimeType: string,
): boolean {
  const mime = declaredMimeType.trim().toLowerCase();
  if (mime === "application/pdf") {
    return header.length >= 5 &&
      header[0] === 0x25 &&
      header[1] === 0x50 &&
      header[2] === 0x44 &&
      header[3] === 0x46 &&
      header[4] === 0x2d;
  }
  if (mime === "image/jpeg") {
    return header.length >= 3 &&
      header[0] === 0xff &&
      header[1] === 0xd8 &&
      header[2] === 0xff;
  }
  if (mime === "image/png") {
    return header.length >= 8 &&
      header[0] === 0x89 &&
      header[1] === 0x50 &&
      header[2] === 0x4e &&
      header[3] === 0x47 &&
      header[4] === 0x0d &&
      header[5] === 0x0a &&
      header[6] === 0x1a &&
      header[7] === 0x0a;
  }
  if (mime === "image/webp") {
    return header.length >= 12 &&
      header[0] === 0x52 &&
      header[1] === 0x49 &&
      header[2] === 0x46 &&
      header[3] === 0x46 &&
      header[8] === 0x57 &&
      header[9] === 0x45 &&
      header[10] === 0x42 &&
      header[11] === 0x50;
  }
  return false;
}

/**
 * Inspects at most the first 12 bytes of a `ReadableStream` to verify the file
 * signature matches `declaredMimeType` without buffering the whole file.
 * On mismatch/truncation, cancels the underlying stream and throws
 * `DOCUMENT_SIGNATURE_MISMATCH`.
 */
export async function verifyMagicBytesStream(
  stream: ReadableStream<Uint8Array>,
  declaredMimeType: string,
): Promise<ReadableStream<Uint8Array>> {
  const reader = stream.getReader();
  const bufferedChunks: Uint8Array[] = [];
  let collected = 0;

  while (collected < MAX_SIGNATURE_BYTES) {
    const { value, done } = await reader.read();
    if (done) {
      break;
    }
    if (value && value.byteLength > 0) {
      bufferedChunks.push(value);
      collected += value.byteLength;
    }
  }

  const headerLen = Math.min(collected, MAX_SIGNATURE_BYTES);
  const header = new Uint8Array(headerLen);
  let offset = 0;
  for (const chunk of bufferedChunks) {
    const take = Math.min(chunk.byteLength, headerLen - offset);
    header.set(chunk.subarray(0, take), offset);
    offset += take;
    if (offset >= headerLen) {
      break;
    }
  }

  if (!matchesDocumentMagicBytes(header, declaredMimeType)) {
    await reader.cancel().catch(() => {});
    throw new Error("DOCUMENT_SIGNATURE_MISMATCH");
  }

  let chunkIdx = 0;
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (chunkIdx < bufferedChunks.length) {
        controller.enqueue(bufferedChunks[chunkIdx++]);
        return;
      }
      const { value, done } = await reader.read();
      if (done) {
        controller.close();
        return;
      }
      controller.enqueue(value);
    },
    cancel(reason) {
      return reader.cancel(reason);
    },
  });
}

function isNotFoundError(
  err: { message?: string; statusCode?: string | number; error?: string },
): boolean {
  const status = String(err.statusCode ?? "");
  const msg = (err.message ?? "").toLowerCase();
  const code = (err.error ?? "").toLowerCase();
  return status === "404" || code === "not_found" ||
    msg.includes("not found") ||
    msg.includes("no such");
}

function encodeStoragePath(storagePath: string): string {
  return storagePath
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
}

type SingleDeleteOutcome =
  | "deleted"
  | "already_missing"
  | "definitive_failure"
  | "ambiguous";

async function deleteObjectRestWithAbort(
  storagePath: string,
  timeoutMs: number,
  supabaseUrl: string,
  anonKey: string,
  accessToken: string,
  fetchFn: typeof fetch,
): Promise<SingleDeleteOutcome> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  const normalizedUrl = supabaseUrl.replace(/\/+$/, "");
  const encodedPath = encodeStoragePath(storagePath);

  try {
    const response = await fetchFn(
      `${normalizedUrl}/storage/v1/object/${APPLICATION_DOCUMENTS_BUCKET}/${encodedPath}`,
      {
        method: "DELETE",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          apikey: anonKey,
        },
        signal: controller.signal,
      },
    );

    if (response.ok) {
      await response.body?.cancel().catch(() => {});
      return "deleted";
    }

    if (response.status === 404) {
      await response.body?.cancel().catch(() => {});
      return "already_missing";
    }

    const body = (await response.json().catch(() => null)) as
      | { message?: string; statusCode?: string | number; error?: string }
      | null;

    if (body && isNotFoundError(body)) {
      return "already_missing";
    }

    // Explicit HTTP response confirms the server rejected the DELETE attempt.
    return "definitive_failure";
  } catch {
    // Abort/timeout or dropped socket: outcome on the Storage server is ambiguous.
    return "ambiguous";
  } finally {
    clearTimeout(timer);
  }
}

function resolveRestConfig(options: StorageDeleteOptions): {
  supabaseUrl: string;
  anonKey: string;
  accessToken: string;
} | null {
  if (options.supabaseUrl && options.anonKey && options.accessToken) {
    return {
      supabaseUrl: options.supabaseUrl,
      anonKey: options.anonKey,
      accessToken: options.accessToken,
    };
  }
  if (options.accessToken) {
    try {
      return {
        supabaseUrl: getRequiredEnv("SUPABASE_URL"),
        anonKey: getRequiredEnv("SUPABASE_ANON_KEY"),
        accessToken: options.accessToken,
      };
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * Idempotently removes a private Storage object using direct Storage REST
 * `DELETE` with real `AbortSignal` propagation whenever auth credentials are
 * available, falling back to `supabase.storage.remove()` only for legacy callers
 * without REST credentials.
 *
 * Clearly distinguishes:
 * - `"deleted"`: confirmed deleted
 * - `"already_missing"`: confirmed absent (404 / not_found)
 * - `"failed"`: definitive HTTP error rejection from Storage
 * - `"ambiguous"`: timeout/abort/network drop where Storage may still commit
 * - `"lock_lost"`: `beforeRetry` returned false or threw
 */
export async function deleteStorageObjectIdempotent(
  supabase: SupabaseClient,
  storagePath: string,
  maxAttempts = 3,
  options: StorageDeleteOptions = {},
): Promise<StorageDeleteStatus> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_STORAGE_DELETE_TIMEOUT_MS;
  const retryBackoffMs = options.retryBackoffMs ?? 150;
  const fetchFn = options.fetchFn ?? fetch;
  const restConfig = resolveRestConfig(options);
  let sawAmbiguous = false;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    if (attempt > 1 && options.beforeRetry) {
      let stillOwned = false;
      try {
        stillOwned = await options.beforeRetry();
      } catch {
        return "lock_lost";
      }
      if (!stillOwned) {
        return "lock_lost";
      }
    }

    let outcome: SingleDeleteOutcome;
    if (restConfig) {
      outcome = await deleteObjectRestWithAbort(
        storagePath,
        timeoutMs,
        restConfig.supabaseUrl,
        restConfig.anonKey,
        restConfig.accessToken,
        fetchFn,
      );
    } else {
      try {
        const { error } = await supabase.storage
          .from(APPLICATION_DOCUMENTS_BUCKET)
          .remove([storagePath]);

        if (!error) {
          outcome = "deleted";
        } else if (isNotFoundError(error)) {
          outcome = "already_missing";
        } else {
          outcome = "definitive_failure";
        }
      } catch {
        outcome = "ambiguous";
      }
    }

    if (outcome === "deleted" || outcome === "already_missing") {
      return outcome;
    }
    if (outcome === "ambiguous") {
      sawAmbiguous = true;
    }

    if (attempt < maxAttempts) {
      await new Promise((resolve) =>
        setTimeout(resolve, retryBackoffMs * attempt)
      );
    }
  }

  return sawAmbiguous ? "ambiguous" : "failed";
}
