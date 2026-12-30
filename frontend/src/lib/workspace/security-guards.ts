/**
 * Centralized frontend defense-in-depth guards for untrusted document preview
 * URLs, external source links, and document deletion lifecycle states.
 *
 * NOTE: Client-side guards never replace server-side RLS, Storage policies,
 * or Edge Function authorization checks.
 */

export type PreviewUrlValidationResult =
  | { valid: true; url: string; origin: string | null }
  | { valid: false; reason: string };

function isLocalhostHostname(hostname: string): boolean {
  return (
    hostname === "localhost" ||
    hostname === "127.0.0.1" ||
    hostname === "[::1]"
  );
}

/**
 * Resolves the exact configured Supabase origin (e.g. `https://<ref>.supabase.co`)
 * without relying on string-prefix comparisons.
 */
export function resolveTrustedStorageOrigin(
  rawSupabaseUrl: string | null | undefined,
): string | null {
  if (!rawSupabaseUrl || typeof rawSupabaseUrl !== "string") {
    return null;
  }
  const trimmed = rawSupabaseUrl.trim();
  if (!trimmed) {
    return null;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.username || parsed.password) {
      return null;
    }
    if (parsed.protocol === "https:") {
      return parsed.origin;
    }
    if (parsed.protocol === "http:" && isLocalhostHostname(parsed.hostname)) {
      return parsed.origin;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Validates an untrusted document preview URL before rendering inside `<img>`,
 * `<iframe>`, or an external `<a>` link.
 *
 * Rules:
 * - Rejects `javascript:`, `data:`, `file:`, `vbscript:`, malformed URLs, and
 *   URLs containing embedded credentials (`user:pass@host`).
 * - Permits `https:` only when `parsed.origin` matches the exact trusted
 *   storage origin (if supplied) or fails closed if a trusted origin is required.
 * - Permits `http:` ONLY on exact `localhost`/`127.0.0.1`/`[::1]` matching
 *   the configured local Supabase origin.
 * - Permits `blob:` only when explicitly enabled by the caller.
 * - Never embeds raw signed URLs or tokens in returned error messages.
 */
export function validateDocumentPreviewUrl(
  rawUrl: string | null | undefined,
  options?: {
    trustedOrigin?: string | null;
    requireTrustedOrigin?: boolean;
    allowBlob?: boolean;
  },
): PreviewUrlValidationResult {
  if (!rawUrl || typeof rawUrl !== "string") {
    return { valid: false, reason: "Document preview URL is missing." };
  }

  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { valid: false, reason: "Document preview URL is empty." };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      valid: false,
      reason: "Document preview link is invalid and was blocked.",
    };
  }

  if (parsed.protocol === "blob:") {
    if (options?.allowBlob) {
      return { valid: true, url: trimmed, origin: null };
    }
    return {
      valid: false,
      reason: "Unsupported document preview protocol.",
    };
  }

  if (parsed.username || parsed.password) {
    return {
      valid: false,
      reason: "Document preview link contains unsupported credentials.",
    };
  }

  const isHttps = parsed.protocol === "https:";
  const isLocalHttp =
    parsed.protocol === "http:" && isLocalhostHostname(parsed.hostname);

  if (!isHttps && !isLocalHttp) {
    return {
      valid: false,
      reason: "Unsupported document preview protocol.",
    };
  }

  const expectedOrigin = options?.trustedOrigin
    ? resolveTrustedStorageOrigin(options.trustedOrigin)
    : null;

  if (options?.requireTrustedOrigin && !expectedOrigin) {
    return {
      valid: false,
      reason: "Storage origin is not configured for document previews.",
    };
  }

  if (expectedOrigin && parsed.origin !== expectedOrigin) {
    return {
      valid: false,
      reason: "Document preview origin does not match trusted storage.",
    };
  }

  return { valid: true, url: parsed.toString(), origin: parsed.origin };
}

/**
 * Strict validator for external official/cited source links (`https:` only,
 * no embedded credentials, no `javascript:`/`data:`/`http:` links).
 */
export function isSafeExternalHttpsUrl(
  rawUrl: string | null | undefined,
): boolean {
  if (!rawUrl || typeof rawUrl !== "string") {
    return false;
  }
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return false;
  }
  try {
    const parsed = new URL(trimmed);
    return (
      parsed.protocol === "https:" &&
      !parsed.username &&
      !parsed.password
    );
  } catch {
    return false;
  }
}

/**
 * Checks whether a document is currently in the backend's terminal durable
 * `deleting` lifecycle state (`202612300010_document_deletion_state.sql`).
 *
 * Defense-in-depth UI helper only — backend Storage/RLS/Edge Functions remain
 * authoritative.
 */
export function isDocumentDeleting(
  doc: { processing_status?: string | null } | null | undefined,
): boolean {
  return doc?.processing_status === "deleting";
}

export function canPreviewDocument(
  doc: { processing_status?: string | null } | null | undefined,
): { allowed: true } | { allowed: false; reason: string } {
  if (!doc) {
    return { allowed: false, reason: "Document is unavailable." };
  }
  if (isDocumentDeleting(doc)) {
    return {
      allowed: false,
      reason:
        "This document is currently being removed and cannot be previewed.",
    };
  }
  return { allowed: true };
}
