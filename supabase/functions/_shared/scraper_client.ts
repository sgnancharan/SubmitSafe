import { getOptionalEnv } from "./env.ts";

const SCRAPERAPI_ENDPOINT = "https://api.scraperapi.com";
const DEFAULT_TIMEOUT_MS = 20_000;
const MAX_HTML_BYTES = 1_500_000;
const MAX_EXCERPT_CHARS = 12_000;
const MAX_HEADINGS = 24;
const MAX_LINKS = 25;

export interface ScraperClientDeps {
  fetchFn?: typeof fetch;
  apiKey?: string;
  timeoutMs?: number;
}

export interface ExtractedLink {
  label: string;
  url: string;
}

export interface ScrapeResult {
  ok: boolean;
  url: string;
  status:
    | "scraped"
    | "blocked"
    | "rate_limited"
    | "timeout"
    | "failed";
  httpStatus?: number;
  title: string;
  headings: string[];
  excerpt: string;
  links: ExtractedLink[];
  lastUpdatedText: string | null;
  contentHash: string | null;
  errorReason?: string;
}

export function isScraperApiConfigured(apiKeyOverride?: string): boolean {
  const key = apiKeyOverride?.trim() ?? getOptionalEnv("SCRAPERAPI_API_KEY");
  return Boolean(key && key.length > 0);
}

/**
 * Validates that a target URL is safe to fetch via ScraperAPI (prevents SSRF
 * against loopback, private RFC1918, link-local, metadata, and non-HTTP schemes).
 */
export function isSafePublicScrapeUrl(rawUrl: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return false;
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return false;
  }

  if (parsed.username || parsed.password) {
    return false;
  }

  const host = parsed.hostname.toLowerCase();
  if (
    host === "localhost" ||
    host === "0.0.0.0" ||
    host === "[::1]" ||
    host.endsWith(".local") ||
    host.endsWith(".internal")
  ) {
    return false;
  }

  // Reject bare IPv4 private, loopback, and cloud metadata ranges.
  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (ipv4Match) {
    const a = Number.parseInt(ipv4Match[1], 10);
    const b = Number.parseInt(ipv4Match[2], 10);
    if (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      a >= 224
    ) {
      return false;
    }
  }

  // Reject bare IPv6 literals pointing at loopback/unique-local/link-local.
  if (host.startsWith("[") && host.endsWith("]")) {
    const inner = host.slice(1, -1);
    if (
      inner === "::1" ||
      inner.startsWith("fc") ||
      inner.startsWith("fd") ||
      inner.startsWith("fe80:")
    ) {
      return false;
    }
  }

  return true;
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&#(\d+);/g, (_match, dec) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000
        ? String.fromCodePoint(code)
        : " ";
    });
}

function stripTags(html: string): string {
  return decodeHtmlEntities(html.replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

function detectAntiBotOrBlockedPage(html: string, text: string): boolean {
  const sample = `${html.slice(0, 4000)} ${text.slice(0, 1500)}`;
  return /\b(?:cf-browser-verification|captcha|verify you are human|access denied|attention required! \| cloudflare|bot detection)\b/i
    .test(sample) && text.length < 1800;
}

function extractLastUpdated(text: string): string | null {
  const patterns = [
    /last\s+updated\s*(?:on|:)?\s*([A-Za-z0-9,./\- ]{4,40})/i,
    /updated\s*:\s*([A-Za-z0-9,./\- ]{4,40})/i,
  ];
  for (const pattern of patterns) {
    const match = pattern.exec(text);
    if (match?.[1]) {
      return match[1].trim().slice(0, 60);
    }
  }
  return null;
}

async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * Extracts structured readable text, headings, official action links, and
 * last-updated indicators from raw HTML without executing scripts.
 */
export async function parseScrapedHtml(
  pageUrl: string,
  rawHtml: string,
): Promise<{
  title: string;
  headings: string[];
  excerpt: string;
  links: ExtractedLink[];
  lastUpdatedText: string | null;
  contentHash: string;
  blocked: boolean;
}> {
  const boundedHtml = rawHtml.slice(0, MAX_HTML_BYTES);

  const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(boundedHtml);
  const title = titleMatch ? stripTags(titleMatch[1]).slice(0, 260) : "";

  const sanitized = boundedHtml
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<svg[\s\S]*?<\/svg>/gi, " ");

  const headings: string[] = [];
  const headingRegex = /<h[1-3][^>]*>([\s\S]*?)<\/h[1-3]>/gi;
  let hMatch: RegExpExecArray | null;
  while ((hMatch = headingRegex.exec(sanitized)) !== null) {
    const text = stripTags(hMatch[1]).slice(0, 160);
    if (text.length >= 2 && !headings.includes(text)) {
      headings.push(text);
    }
    if (headings.length >= MAX_HEADINGS) break;
  }

  const links: ExtractedLink[] = [];
  const seenLinks = new Set<string>();
  const linkRegex = /<a\b[^>]*href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let lMatch: RegExpExecArray | null;
  while ((lMatch = linkRegex.exec(sanitized)) !== null) {
    const href = decodeHtmlEntities(lMatch[1].trim());
    const label = stripTags(lMatch[2]).slice(0, 120);
    if (!label || !href) continue;

    let resolved: URL;
    try {
      resolved = new URL(href, pageUrl);
    } catch {
      continue;
    }

    if (resolved.protocol !== "https:" && resolved.protocol !== "http:") {
      continue;
    }

    const normalized = resolved.toString();
    if (seenLinks.has(normalized)) continue;

    // Keep links relevant to application actions, forms, tracking, or official docs.
    if (
      /\b(?:apply|form|download|pdf|track|status|contact|guideline|instruction|eligibility|portal|document|login|register|certificate|faq|help)\b/i
        .test(`${label} ${resolved.pathname}`)
    ) {
      seenLinks.add(normalized);
      links.push({ label, url: normalized });
    }
    if (links.length >= MAX_LINKS) break;
  }

  const bodyMatch = /<main[\s\S]*?<\/main>/i.exec(sanitized) ??
    /<article[\s\S]*?<\/article>/i.exec(sanitized) ??
    /<body[\s\S]*?<\/body>/i.exec(sanitized);

  const mainText = stripTags(bodyMatch ? bodyMatch[0] : sanitized);
  const blocked = detectAntiBotOrBlockedPage(boundedHtml, mainText);
  const excerpt = mainText.slice(0, MAX_EXCERPT_CHARS);
  const lastUpdatedText = extractLastUpdated(mainText);
  const contentHash = await sha256Hex(excerpt);

  return {
    title,
    headings,
    excerpt,
    links,
    lastUpdatedText,
    contentHash,
    blocked,
  };
}

/**
 * Fetches a single public webpage through ScraperAPI without bypassing
 * authentication, CAPTCHAs, or access controls. Fails safely when unconfigured.
 */
export async function scrapePageWithScraperApi(
  targetUrl: string,
  options: { renderJs?: boolean } = {},
  deps: ScraperClientDeps = {},
): Promise<ScrapeResult> {
  if (!isSafePublicScrapeUrl(targetUrl)) {
    return {
      ok: false,
      url: targetUrl,
      status: "blocked",
      title: "",
      headings: [],
      excerpt: "",
      links: [],
      lastUpdatedText: null,
      contentHash: null,
      errorReason: "Target URL is not an allowed public HTTP(S) address.",
    };
  }

  const apiKey = deps.apiKey?.trim() ?? getOptionalEnv("SCRAPERAPI_API_KEY");
  if (!apiKey) {
    return {
      ok: false,
      url: targetUrl,
      status: "failed",
      title: "",
      headings: [],
      excerpt: "",
      links: [],
      lastUpdatedText: null,
      contentHash: null,
      errorReason:
        "SCRAPERAPI_API_KEY is not configured in Supabase Edge Function secrets.",
    };
  }

  const fetchFn = deps.fetchFn ?? fetch;
  const timeoutMs = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const params = new URLSearchParams({
    api_key: apiKey,
    url: targetUrl,
    render: options.renderJs ? "true" : "false",
  });

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  let response: Response;
  try {
    response = await fetchFn(`${SCRAPERAPI_ENDPOINT}?${params.toString()}`, {
      method: "GET",
      headers: { Accept: "text/html,application/xhtml+xml,text/plain" },
      signal: controller.signal,
    });
  } catch (err) {
    clearTimeout(timer);
    if (err instanceof DOMException && err.name === "AbortError") {
      return {
        ok: false,
        url: targetUrl,
        status: "timeout",
        title: "",
        headings: [],
        excerpt: "",
        links: [],
        lastUpdatedText: null,
        contentHash: null,
        errorReason: "Page extraction timed out.",
      };
    }
    return {
      ok: false,
      url: targetUrl,
      status: "failed",
      title: "",
      headings: [],
      excerpt: "",
      links: [],
      lastUpdatedText: null,
      contentHash: null,
      errorReason: "Network error during page extraction.",
    };
  } finally {
    clearTimeout(timer);
  }

  if (response.status === 429) {
    return {
      ok: false,
      url: targetUrl,
      status: "rate_limited",
      httpStatus: 429,
      title: "",
      headings: [],
      excerpt: "",
      links: [],
      lastUpdatedText: null,
      contentHash: null,
      errorReason: "ScraperAPI rate limit reached.",
    };
  }

  if (response.status === 401 || response.status === 403) {
    return {
      ok: false,
      url: targetUrl,
      status: "blocked",
      httpStatus: response.status,
      title: "",
      headings: [],
      excerpt: "",
      links: [],
      lastUpdatedText: null,
      contentHash: null,
      errorReason:
        `Website or access control blocked extraction (HTTP ${response.status}).`,
    };
  }

  if (!response.ok) {
    return {
      ok: false,
      url: targetUrl,
      status: "failed",
      httpStatus: response.status,
      title: "",
      headings: [],
      excerpt: "",
      links: [],
      lastUpdatedText: null,
      contentHash: null,
      errorReason: `Page returned HTTP ${response.status}.`,
    };
  }

  let html: string;
  try {
    html = await response.text();
  } catch {
    return {
      ok: false,
      url: targetUrl,
      status: "failed",
      httpStatus: response.status,
      title: "",
      headings: [],
      excerpt: "",
      links: [],
      lastUpdatedText: null,
      contentHash: null,
      errorReason: "Unable to read page response.",
    };
  }

  const parsed = await parseScrapedHtml(targetUrl, html);
  if (parsed.blocked) {
    return {
      ok: false,
      url: targetUrl,
      status: "blocked",
      httpStatus: response.status,
      title: parsed.title,
      headings: parsed.headings,
      excerpt: "",
      links: [],
      lastUpdatedText: parsed.lastUpdatedText,
      contentHash: null,
      errorReason:
        "Page requires CAPTCHA, login, or anti-bot verification and was skipped.",
    };
  }

  return {
    ok: true,
    url: targetUrl,
    status: "scraped",
    httpStatus: response.status,
    title: parsed.title,
    headings: parsed.headings,
    excerpt: parsed.excerpt,
    links: parsed.links,
    lastUpdatedText: parsed.lastUpdatedText,
    contentHash: parsed.contentHash,
  };
}
