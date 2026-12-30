import { errorResponse } from "./response.ts";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const ALLOWED_DOCUMENT_MIME_TYPES = new Set<string>([
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
]);

export const DEFAULT_ACCEPTED_FORMATS = [
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
] as const;

const ACCEPTED_FORMAT_ALIAS_MAP: Record<string, string> = {
  pdf: "application/pdf",
  "application/pdf": "application/pdf",
  jpeg: "image/jpeg",
  jpg: "image/jpeg",
  "image/jpeg": "image/jpeg",
  "image/jpg": "image/jpeg",
  png: "image/png",
  "image/png": "image/png",
  webp: "image/webp",
  "image/webp": "image/webp",
};

function normalizeAcceptedFormatEntry(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return null;
  const mapped = ACCEPTED_FORMAT_ALIAS_MAP[trimmed];
  return mapped && ALLOWED_DOCUMENT_MIME_TYPES.has(mapped) ? mapped : null;
}

export function sanitizeAcceptedFormats(
  raw: unknown,
  fallbackToDefault = true,
): string[] {
  if (!Array.isArray(raw)) {
    return fallbackToDefault ? [...DEFAULT_ACCEPTED_FORMATS] : [];
  }

  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of raw) {
    const normalized = normalizeAcceptedFormatEntry(item);
    if (normalized && !seen.has(normalized)) {
      seen.add(normalized);
      result.push(normalized);
    }
  }

  if (result.length === 0 && fallbackToDefault) {
    return [...DEFAULT_ACCEPTED_FORMATS];
  }
  return result;
}

export function validateExplicitAcceptedFormats(raw: unknown): string[] | null {
  if (!Array.isArray(raw) || raw.length === 0) {
    return null;
  }

  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of raw) {
    const normalized = normalizeAcceptedFormatEntry(item);
    if (!normalized) {
      return null;
    }
    if (!seen.has(normalized)) {
      seen.add(normalized);
      result.push(normalized);
    }
  }

  return result.length > 0 ? result : null;
}

const HTTPS_URL_REGEX = /https:\/\/[^\s<>"{}|\\^`[\]]+/gi;
const TRAILING_URL_PUNCTUATION = /[.,;:!?)+\]]+$/;

function normalizeExtractedHttpsUrl(raw: string): string | null {
  const cleaned = raw.trim().replace(TRAILING_URL_PUNCTUATION, "");
  try {
    const parsed = new URL(cleaned);
    if (parsed.protocol !== "https:" || !parsed.hostname) {
      return null;
    }
    return parsed.href;
  } catch {
    return null;
  }
}

export function extractVerifiedHttpsUrlsFromText(text: string): Set<string> {
  const verified = new Set<string>();
  if (!text) return verified;

  const matches = text.match(HTTPS_URL_REGEX) ?? [];
  for (const match of matches) {
    const cleaned = match.replace(TRAILING_URL_PUNCTUATION, "");
    const normalized = normalizeExtractedHttpsUrl(cleaned);
    if (normalized) {
      verified.add(cleaned);
      verified.add(normalized);
    }
  }
  return verified;
}

export function verifyLiteralHttpsUrlInText(
  candidateUrl: unknown,
  sourceText: string,
): string | null {
  if (typeof candidateUrl !== "string") return null;
  const trimmed = candidateUrl.trim();
  if (!trimmed || !sourceText) return null;

  const normalized = normalizeExtractedHttpsUrl(trimmed);
  if (!normalized) return null;

  const verifiedUrls = extractVerifiedHttpsUrlsFromText(sourceText);
  if (verifiedUrls.has(trimmed) || verifiedUrls.has(normalized)) {
    return normalized;
  }
  return null;
}

export const MAX_JSON_BODY_BYTES = 256 * 1024; // 256 KiB

export function isValidUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_REGEX.test(value.trim());
}

export function isAllowedDocumentMimeType(mimeType: string): boolean {
  return ALLOWED_DOCUMENT_MIME_TYPES.has(mimeType.trim().toLowerCase());
}

/**
 * Normalizes an arbitrary title/label into a valid snake_case requirement code
 * matching `^[a-z0-9]+(?:_[a-z0-9]+)*$` (<= 100 chars).
 */
export function toRequirementCode(
  raw: string,
  fallback = "requirement",
): string {
  const normalized = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 100)
    .replace(/_+$/g, "");
  return normalized.length > 0 ? normalized : fallback;
}

export type ParseJsonResult<T> =
  | { ok: true; data: T }
  | { ok: false; response: Response };

/**
 * Safely parses a bounded JSON request body without logging payload contents.
 */
export async function parseJsonBody<T extends Record<string, unknown>>(
  req: Request,
  maxBytes = MAX_JSON_BODY_BYTES,
): Promise<ParseJsonResult<T>> {
  const contentLengthHeader = req.headers.get("Content-Length");
  if (contentLengthHeader) {
    const declaredLength = Number.parseInt(contentLengthHeader, 10);
    if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
      return {
        ok: false,
        response: errorResponse(
          req,
          "PAYLOAD_TOO_LARGE",
          `Request body exceeds maximum allowed size of ${maxBytes} bytes.`,
          413,
        ),
      };
    }
  }

  let rawText: string;
  try {
    rawText = await req.text();
  } catch {
    return {
      ok: false,
      response: errorResponse(
        req,
        "INVALID_BODY",
        "Unable to read request body.",
        400,
      ),
    };
  }

  const byteLength = new TextEncoder().encode(rawText).byteLength;
  if (byteLength > maxBytes) {
    return {
      ok: false,
      response: errorResponse(
        req,
        "PAYLOAD_TOO_LARGE",
        `Request body exceeds maximum allowed size of ${maxBytes} bytes.`,
        413,
      ),
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return {
      ok: false,
      response: errorResponse(
        req,
        "INVALID_JSON",
        "Request body must be valid JSON.",
        400,
      ),
    };
  }

  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return {
      ok: false,
      response: errorResponse(
        req,
        "INVALID_JSON",
        "Request body must be a JSON object.",
        400,
      ),
    };
  }

  return { ok: true, data: parsed as T };
}
