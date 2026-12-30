import { getGeminiConfig } from "./gemini.ts";
import {
  INLINE_FALLBACK_MAX_BYTES,
  MAX_EDGE_PROCESSABLE_BYTES,
} from "./storage.ts";

const GEMINI_API_BASE = "https://generativelanguage.googleapis.com";
const RETRYABLE_HTTP_STATUS = new Set([429, 500, 502, 503, 504]);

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
}

export interface GeminiClientDeps {
  fetchFn?: typeof fetch;
  apiKey?: string;
  model?: string;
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

async function fetchWithRetry(
  url: string,
  init: RequestInit,
  fetchFn: typeof fetch,
  timeoutMs = 45_000,
  maxAttempts = 3,
): Promise<Response> {
  let lastError: unknown;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetchFn(url, {
        ...init,
        signal: controller.signal,
      });
      clearTimeout(timer);

      if (response.ok || !RETRYABLE_HTTP_STATUS.has(response.status)) {
        return response;
      }

      if (attempt < maxAttempts) {
        await response.body?.cancel().catch(() => {});
        await new Promise((resolve) => setTimeout(resolve, 250 * attempt));
        continue;
      }
      return response;
    } catch (err) {
      clearTimeout(timer);
      lastError = err;
      if (attempt < maxAttempts) {
        await new Promise((resolve) => setTimeout(resolve, 250 * attempt));
        continue;
      }
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error("Gemini API request failed.");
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
 * two-step resumable upload protocol without base64-encoding large files in V8.
 */
export async function uploadFileResumableToGemini(
  params: {
    stream: ReadableStream<Uint8Array>;
    contentLength: number;
    mimeType: string;
    displayName: string;
  },
  deps: GeminiClientDeps = {},
): Promise<GeminiFileReference> {
  if (params.contentLength > MAX_EDGE_PROCESSABLE_BYTES) {
    throw new Error("FILE_TOO_LARGE_FOR_EDGE_PROCESSING");
  }

  const { apiKey, fetchFn } = resolveCredentials(deps);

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
    20_000,
    2,
  );

  if (!startRes.ok) {
    await startRes.body?.cancel().catch(() => {});
    throw new Error(`Gemini upload start failed with HTTP ${startRes.status}.`);
  }

  const uploadUrl = startRes.headers.get("x-goog-upload-url");
  await startRes.body?.cancel().catch(() => {});
  if (!uploadUrl) {
    throw new Error("Gemini upload start response missing upload URL.");
  }

  const uploadRes = await fetchFn(uploadUrl, {
    method: "POST",
    headers: {
      "Content-Length": String(params.contentLength),
      "X-Goog-Upload-Offset": "0",
      "X-Goog-Upload-Command": "upload, finalize",
    },
    body: params.stream,
  });

  if (!uploadRes.ok) {
    await uploadRes.body?.cancel().catch(() => {});
    throw new Error(`Gemini file upload failed with HTTP ${uploadRes.status}.`);
  }

  const payload = (await uploadRes.json()) as {
    file?: { uri?: string; name?: string; mimeType?: string };
  };

  if (!payload.file?.uri || !payload.file?.name) {
    throw new Error("Gemini file upload returned incomplete file metadata.");
  }

  return {
    uri: payload.file.uri,
    name: payload.file.name,
    mimeType: payload.file.mimeType ?? params.mimeType,
  };
}

/**
 * Deletes an ephemeral Gemini Files API upload. Best-effort cleanup so
 * user documents do not remain retained in Gemini file storage.
 */
export async function deleteGeminiFile(
  fileName: string,
  deps: GeminiClientDeps = {},
): Promise<void> {
  const { apiKey, fetchFn } = resolveCredentials(deps);
  const normalizedName = fileName.startsWith("files/")
    ? fileName
    : `files/${fileName}`;

  const res = await fetchFn(
    `${GEMINI_API_BASE}/v1beta/${normalizedName}`,
    {
      method: "DELETE",
      headers: {
        "x-goog-api-key": apiKey,
      },
    },
  );
  await res.body?.cancel().catch(() => {});
}

/**
 * Invokes Gemini `generateContent` with structured JSON output using the
 * centrally configured `GEMINI_MODEL` and `x-goog-api-key` header.
 */
export async function generateStructuredJson<T>(
  options: GeminiGenerateOptions,
  deps: GeminiClientDeps = {},
): Promise<{ data: T; model: string }> {
  const { apiKey, model, fetchFn } = resolveCredentials(deps);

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
    options.timeoutMs ?? 50_000,
    3,
  );

  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    throw new Error(
      `Gemini generateContent failed with HTTP ${response.status}.`,
    );
  }

  const rawResult = (await response.json()) as {
    candidates?: Array<{
      content?: { parts?: Array<{ text?: string }> };
    }>;
  };

  const jsonText = rawResult.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!jsonText) {
    throw new Error("Gemini returned an empty structured response.");
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    throw new Error("Gemini returned invalid JSON output.");
  }

  return { data: parsed as T, model };
}
