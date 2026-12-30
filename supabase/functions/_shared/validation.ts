import { errorResponse } from "./response.ts";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const ALLOWED_DOCUMENT_MIME_TYPES = new Set<string>([
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
]);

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
