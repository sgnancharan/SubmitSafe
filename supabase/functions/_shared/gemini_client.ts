import { getGeminiConfig } from "./gemini.ts";
import {
  INLINE_FALLBACK_MAX_BYTES,
  MAX_EDGE_PROCESSABLE_BYTES,
} from "./storage.ts";

const GEMINI_API_BASE = "https://generativelanguage.googleapis.com";
const RETRYABLE_HTTP_STATUS = new Set([429, 500, 502, 503, 504]);

export const DEFAULT_GEMINI_TIMEOUTS = {
  uploadStartMs: 20_000,
  uploadChunkMs: 45_000,
  generateMs: 50_000,
  deleteMs: 10_000,
} as const;

export type GeminiOperation =
  | "upload_start"
  | "upload_chunk"
  | "generate"
  | "delete";

export type GeminiRequestErrorKind =
  | "timeout"
  | "cancelled"
  | "http"
  | "network";

/**
 * Safe typed error for outbound Gemini calls. Messages never include API keys,
 * upload URLs, document contents, or PII.
 */
export class GeminiRequestError extends Error {
  readonly kind: GeminiRequestErrorKind;
  readonly operation: GeminiOperation;
  readonly status?: number;
  readonly retryable: boolean;

  constructor(
    kind: GeminiRequestErrorKind,
    operation: GeminiOperation,
    message: string,
    options?: { status?: number; retryable?: boolean },
  ) {
    super(message);
    this.name = "GeminiRequestError";
    this.kind = kind;
    this.operation = operation;
    this.status = options?.status;
    this.retryable = options?.retryable ?? false;
  }
}

export interface GeminiFileReference {
  uri: string;
  name: string;
  mimeType: string;
}

export interface GeminiGenerateOptions {
  systemInstruction: string;
  prompt: string;
  responseSchema: Record<string, unknown>;
  file?: GeminiFileReference;
  inlineFile?: {
    mimeType: string;
    bytes: Uint8Array;
  };
  temperature?: number;
  maxOutputTokens?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface GeminiClientDeps {
  fetchFn?: typeof fetch;
  apiKey?: string;
  model?: string;
  uploadStartTimeoutMs?: number;
  uploadChunkTimeoutMs?: number;
  generateTimeoutMs?: number;
  deleteTimeoutMs?: number;
  signal?: AbortSignal;
}

function encodeBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    parts.push(String.fromCharCode(...chunk));
  }
  return btoa(parts.join(""));
}

function normalizeTimeoutMs(candidate: number | undefined, fallback: number) {
  if (
    typeof candidate === "number" &&
    Number.isFinite(candidate) &&
    candidate > 0
  ) {
    return candidate;
  }
  return fallback;
}

/**
 * Performs a single outbound HTTP call with a real `AbortController` timeout
 * linked to an optional caller `AbortSignal`. Always clears timers and removes
 * abort listeners in `finally`.
 */
async function fetchWithAbortTimeout(
  url: string,
  init: RequestInit,
  fetchFn: typeof fetch,
  timeoutMs: number,
  operation: GeminiOperation,
  callerSignal?: AbortSignal,
): Promise<Response> {
  if (callerSignal?.aborted) {
    throw new GeminiRequestError(
      "cancelled",
      operation,
      `Gemini ${operation} cancelled by caller.`,
      { retryable: false },
    );
  }

  const controller = new AbortController();
  let timedOut = false;

  const onCallerAbort = () => {
    controller.abort(callerSignal?.reason);
  };

  if (callerSignal) {
    callerSignal.addEventListener("abort", onCallerAbort, { once: true });
  }

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  try {
    return await fetchFn(url, {
      ...init,
      signal: controller.signal,
    });
  } catch {
    if (callerSignal?.aborted && !timedOut) {
      throw new GeminiRequestError(
        "cancelled",
        operation,
        `Gemini ${operation} cancelled by caller.`,
        { retryable: false },
      );
    }
    if (timedOut) {
      throw new GeminiRequestError(
        "timeout",
        operation,
        `Gemini ${operation} timed out after ${timeoutMs}ms.`,
        { retryable: false },
      );
    }
    throw new GeminiRequestError(
      "network",
      operation,
      `Gemini ${operation} failed due to a network error.`,
      { retryable: true },
    );
  } finally {
    clearTimeout(timer);
    if (callerSignal) {
      callerSignal.removeEventListener("abort", onCallerAbort);
    }
  }
}

async function fetchWithRetry(
  url: string,
  init: RequestInit,
  fetchFn: typeof fetch,
  options: {
    timeoutMs: number;
    maxAttempts: number;
    operation: GeminiOperation;
    callerSignal?: AbortSignal;
  },
): Promise<Response> {
  let lastError: GeminiRequestError | undefined;

  for (let attempt = 1; attempt <= options.maxAttempts; attempt++) {
    try {
      const response = await fetchWithAbortTimeout(
        url,
        init,
        fetchFn,
        options.timeoutMs,
        options.operation,
        options.callerSignal,
      );

      if (response.ok || !RETRYABLE_HTTP_STATUS.has(response.status)) {
        return response;
      }

      if (attempt < options.maxAttempts) {
        await response.body?.cancel().catch(() => {});
        await waitWithAbort(
          250 * attempt,
          options.callerSignal,
          options.operation,
        );
        continue;
      }
      return response;
    } catch (err) {
      const typedErr = err instanceof GeminiRequestError
        ? err
        : new GeminiRequestError(
          "network",
          options.operation,
          `Gemini ${options.operation} failed.`,
          { retryable: false },
        );
      lastError = typedErr;

      // Never retry caller cancellations or timeouts blindly.
      if (
        !typedErr.retryable ||
        typedErr.kind === "cancelled" ||
        typedErr.kind === "timeout" ||
        attempt >= options.maxAttempts
      ) {
        throw typedErr;
      }

      await waitWithAbort(
        250 * attempt,
        options.callerSignal,
        options.operation,
      );
    }
  }

  throw lastError ??
    new GeminiRequestError(
      "network",
      options.operation,
      `Gemini ${options.operation} failed.`,
    );
}

async function waitWithAbort(
  delayMs: number,
  callerSignal: AbortSignal | undefined,
  operation: GeminiOperation,
): Promise<void> {
  if (callerSignal?.aborted) {
    throw new GeminiRequestError(
      "cancelled",
      operation,
      `Gemini ${operation} cancelled by caller.`,
      { retryable: false },
    );
  }
  await new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(
        new GeminiRequestError(
          "cancelled",
          operation,
          `Gemini ${operation} cancelled by caller.`,
          { retryable: false },
        ),
      );
    };
    const timer = setTimeout(() => {
      if (callerSignal) {
        callerSignal.removeEventListener("abort", onAbort);
      }
      resolve();
    }, delayMs);
    if (callerSignal) {
      callerSignal.addEventListener("abort", onAbort, { once: true });
    }
  });
}

function resolveCredentials(deps: GeminiClientDeps): {
  apiKey: string;
  model: string;
  fetchFn: typeof fetch;
} {
  const config = deps.apiKey && deps.model
    ? { apiKey: deps.apiKey, model: deps.model }
    : getGeminiConfig();
  return {
    apiKey: deps.apiKey ?? config.apiKey,
    model: deps.model ?? config.model,
    fetchFn: deps.fetchFn ?? fetch,
  };
}

/**
 * Streams a document from Storage directly to the Gemini Files API using the
 * two-step resumable upload protocol with explicit AbortController timeouts.
 * Chunk upload is non-idempotent (one-shot stream) and is NEVER retried blindly.
 */
export async function uploadFileResumableToGemini(
  params: {
    stream: ReadableStream<Uint8Array>;
    contentLength: number;
    mimeType: string;
    displayName: string;
    uploadStartTimeoutMs?: number;
    uploadChunkTimeoutMs?: number;
    signal?: AbortSignal;
  },
  deps: GeminiClientDeps = {},
): Promise<GeminiFileReference> {
  if (params.contentLength > MAX_EDGE_PROCESSABLE_BYTES) {
    throw new Error("FILE_TOO_LARGE_FOR_EDGE_PROCESSING");
  }

  const { apiKey, fetchFn } = resolveCredentials(deps);
  const callerSignal = params.signal ?? deps.signal;
  const startTimeoutMs = normalizeTimeoutMs(
    params.uploadStartTimeoutMs ?? deps.uploadStartTimeoutMs,
    DEFAULT_GEMINI_TIMEOUTS.uploadStartMs,
  );
  const chunkTimeoutMs = normalizeTimeoutMs(
    params.uploadChunkTimeoutMs ?? deps.uploadChunkTimeoutMs,
    DEFAULT_GEMINI_TIMEOUTS.uploadChunkMs,
  );

  const startRes = await fetchWithRetry(
    `${GEMINI_API_BASE}/upload/v1beta/files`,
    {
      method: "POST",
      headers: {
        "x-goog-api-key": apiKey,
        "X-Goog-Upload-Protocol": "resumable",
        "X-Goog-Upload-Command": "start",
        "X-Goog-Upload-Header-Content-Length": String(params.contentLength),
        "X-Goog-Upload-Header-Content-Type": params.mimeType,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        file: { display_name: params.displayName },
      }),
    },
    fetchFn,
    {
      timeoutMs: startTimeoutMs,
      maxAttempts: 2,
      operation: "upload_start",
      callerSignal,
    },
  );

  if (!startRes.ok) {
    await startRes.body?.cancel().catch(() => {});
    throw new GeminiRequestError(
      "http",
      "upload_start",
      `Gemini upload start failed with HTTP ${startRes.status}.`,
      {
        status: startRes.status,
        retryable: RETRYABLE_HTTP_STATUS.has(startRes.status),
      },
    );
  }

  const uploadUrl = startRes.headers.get("x-goog-upload-url");
  await startRes.body?.cancel().catch(() => {});
  if (!uploadUrl) {
    throw new GeminiRequestError(
      "http",
      "upload_start",
      "Gemini upload start response missing upload URL.",
      { status: startRes.status, retryable: false },
    );
  }

  // Non-idempotent streaming chunk upload: single attempt with explicit timeout.
  const uploadRes = await fetchWithAbortTimeout(
    uploadUrl,
    {
      method: "POST",
      headers: {
        "Content-Length": String(params.contentLength),
        "X-Goog-Upload-Offset": "0",
        "X-Goog-Upload-Command": "upload, finalize",
      },
      body: params.stream,
    },
    fetchFn,
    chunkTimeoutMs,
    "upload_chunk",
    callerSignal,
  );

  if (!uploadRes.ok) {
    await uploadRes.body?.cancel().catch(() => {});
    throw new GeminiRequestError(
      "http",
      "upload_chunk",
      `Gemini file upload failed with HTTP ${uploadRes.status}.`,
      {
        status: uploadRes.status,
        retryable: RETRYABLE_HTTP_STATUS.has(uploadRes.status),
      },
    );
  }

  const payload = (await uploadRes.json()) as {
    file?: { uri?: string; name?: string; mimeType?: string };
  };

  if (!payload.file?.uri || !payload.file?.name) {
    throw new GeminiRequestError(
      "http",
      "upload_chunk",
      "Gemini file upload returned incomplete file metadata.",
      { status: uploadRes.status, retryable: false },
    );
  }

  return {
    uri: payload.file.uri,
    name: payload.file.name,
    mimeType: payload.file.mimeType ?? params.mimeType,
  };
}

/**
 * Deletes an ephemeral Gemini Files API upload with a bounded timeout so
 * best-effort cleanup can never hang request teardown or lock release.
 */
export async function deleteGeminiFile(
  fileName: string,
  deps: GeminiClientDeps = {},
): Promise<void> {
  const { apiKey, fetchFn } = resolveCredentials(deps);
  const normalizedName = fileName.startsWith("files/")
    ? fileName
    : `files/${fileName}`;
  const timeoutMs = normalizeTimeoutMs(
    deps.deleteTimeoutMs,
    DEFAULT_GEMINI_TIMEOUTS.deleteMs,
  );

  const res = await fetchWithAbortTimeout(
    `${GEMINI_API_BASE}/v1beta/${normalizedName}`,
    {
      method: "DELETE",
      headers: {
        "x-goog-api-key": apiKey,
      },
    },
    fetchFn,
    timeoutMs,
    "delete",
    deps.signal,
  );
  await res.body?.cancel().catch(() => {});
}

/**
 * Invokes Gemini `generateContent` with structured JSON output, explicit
 * AbortController timeout, and optional caller cancellation signal.
 */
export async function generateStructuredJson<T>(
  options: GeminiGenerateOptions,
  deps: GeminiClientDeps = {},
): Promise<{ data: T; model: string }> {
  const { apiKey, model, fetchFn } = resolveCredentials(deps);
  const callerSignal = options.signal ?? deps.signal;
  const timeoutMs = normalizeTimeoutMs(
    options.timeoutMs ?? deps.generateTimeoutMs,
    DEFAULT_GEMINI_TIMEOUTS.generateMs,
  );

  const parts: Array<Record<string, unknown>> = [];
  if (options.file) {
    parts.push({
      file_data: {
        mime_type: options.file.mimeType,
        file_uri: options.file.uri,
      },
    });
  } else if (options.inlineFile) {
    if (options.inlineFile.bytes.byteLength > INLINE_FALLBACK_MAX_BYTES) {
      throw new Error("FILE_TOO_LARGE_FOR_INLINE_FALLBACK");
    }
    parts.push({
      inline_data: {
        mime_type: options.inlineFile.mimeType,
        data: encodeBase64(options.inlineFile.bytes),
      },
    });
  }
  parts.push({ text: options.prompt });

  const body = {
    system_instruction: {
      parts: [{ text: options.systemInstruction }],
    },
    contents: [{ role: "user", parts }],
    generationConfig: {
      temperature: options.temperature ?? 0.1,
      maxOutputTokens: options.maxOutputTokens ?? 2048,
      responseMimeType: "application/json",
      responseSchema: options.responseSchema,
    },
  };

  const response = await fetchWithRetry(
    `${GEMINI_API_BASE}/v1beta/models/${
      encodeURIComponent(model)
    }:generateContent`,
    {
      method: "POST",
      headers: {
        "x-goog-api-key": apiKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    },
    fetchFn,
    {
      timeoutMs,
      maxAttempts: 3,
      operation: "generate",
      callerSignal,
    },
  );

  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    throw new GeminiRequestError(
      "http",
      "generate",
      `Gemini generateContent failed with HTTP ${response.status}.`,
      {
        status: response.status,
        retryable: RETRYABLE_HTTP_STATUS.has(response.status),
      },
    );
  }

  const rawResult = (await response.json()) as {
    candidates?: Array<{
      content?: {
        parts?: Array<{ text?: string; thought?: boolean }>;
      };
    }>;
  };

  const responseParts = rawResult.candidates?.[0]?.content?.parts ?? [];
  const jsonText = responseParts.find((p) =>
    typeof p.text === "string" && p.text.trim().length > 0 && !p.thought
  )?.text ??
    responseParts.find((p) =>
      typeof p.text === "string" && p.text.trim().length > 0
    )?.text;
  if (!jsonText) {
    throw new GeminiRequestError(
      "http",
      "generate",
      "Gemini returned an empty structured response.",
      { status: response.status, retryable: false },
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    throw new GeminiRequestError(
      "http",
      "generate",
      "Gemini returned invalid JSON output.",
      { status: response.status, retryable: false },
    );
  }

  return { data: parsed as T, model };
}
