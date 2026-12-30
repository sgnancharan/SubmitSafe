import { getOptionalEnv } from "./env.ts";
import {
  type ApplicationIntakeContext,
  canonicalizeUrl,
  classifySourceAuthority,
  type DiscoveredSourceInput,
  getCategoryDefinition,
} from "./research_types.ts";

const SERPAPI_ENDPOINT = "https://serpapi.com/search.json";
const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_RESULTS_PER_QUERY = 6;
const MAX_QUERIES_PER_JOB = 4;

export interface SerpClientDeps {
  fetchFn?: typeof fetch;
  apiKey?: string;
  timeoutMs?: number;
}

export interface SerpSearchOutcome {
  ok: boolean;
  query: string;
  sources: DiscoveredSourceInput[];
  errorCode?:
    | "NOT_CONFIGURED"
    | "RATE_LIMITED"
    | "TIMEOUT"
    | "HTTP_ERROR"
    | "NETWORK_ERROR";
  errorMessage?: string;
}

export function isSerpApiConfigured(apiKeyOverride?: string): boolean {
  const key = apiKeyOverride?.trim() ?? getOptionalEnv("SERPAPI_API_KEY");
  return Boolean(key && key.length > 0);
}

/**
 * Dynamically generates focused, cost-efficient official-source search queries
 * tailored to the user's structured application intake context.
 */
export function buildResearchQueries(
  intake: ApplicationIntakeContext,
  maxQueries = MAX_QUERIES_PER_JOB,
): string[] {
  const category = getCategoryDefinition(intake.categorySlug);
  const subject = [
    intake.applicationName,
    intake.organization,
    intake.courseOrRole,
  ]
    .filter((part): part is string => Boolean(part && part.trim().length > 0))
    .join(" ")
    .trim();

  const location = [intake.stateOrRegion, intake.country]
    .filter((part): part is string => Boolean(part && part.trim().length > 0))
    .join(" ")
    .trim();

  const cycle = intake.academicYearOrCycle?.trim() ?? "";
  const level = intake.educationLevel?.trim() ?? "";
  const core = [subject || category.label, location, cycle]
    .filter(Boolean)
    .join(" ")
    .trim();

  const queries: string[] = [];

  if (intake.officialUrl) {
    try {
      const host = new URL(intake.officialUrl).hostname;
      queries.push(
        `site:${host} required documents eligibility ${cycle}`.trim(),
      );
    } catch {
      // Ignore malformed optional URL; fall through to standard queries.
    }
  }

  queries.push(`${core} official required documents eligibility`.trim());

  if (intake.categorySlug === "government-certificate") {
    queries.push(
      `${core} how to apply online offline issuing authority fees processing time`
        .trim(),
    );
  } else {
    queries.push(
      `${core} ${level} how to obtain documents portal deadline fees`
        .replace(/\s+/g, " ")
        .trim(),
    );
  }

  if (
    intake.categorySlug === "scholarship-application" ||
    intake.categorySlug === "government-scheme" ||
    intake.categorySlug === "visa-study-abroad"
  ) {
    queries.push(
      `${core} official website site:gov OR site:gov.in OR site:nic.in OR site:edu`
        .trim(),
    );
  } else {
    queries.push(
      `${core} ${category.searchKeywords.slice(0, 2).join(" ")}`.trim(),
    );
  }

  const deduped = new Set<string>();
  for (const q of queries) {
    const normalized = q.replace(/\s+/g, " ").trim();
    if (normalized.length >= 4) {
      deduped.add(normalized);
    }
    if (deduped.size >= maxQueries) break;
  }

  return [...deduped];
}

/**
 * Executes a single bounded SerpApi Google search query and maps organic
 * results into authority-ranked `DiscoveredSourceInput` records.
 * Never logs API keys or raw user context.
 */
export async function searchWithSerpApi(
  query: string,
  options: {
    preferredOfficialUrl?: string;
    numResults?: number;
  } = {},
  deps: SerpClientDeps = {},
): Promise<SerpSearchOutcome> {
  const apiKey = deps.apiKey?.trim() ?? getOptionalEnv("SERPAPI_API_KEY");
  if (!apiKey) {
    return {
      ok: false,
      query,
      sources: [],
      errorCode: "NOT_CONFIGURED",
      errorMessage:
        "SERPAPI_API_KEY is not configured in Supabase Edge Function secrets.",
    };
  }

  const fetchFn = deps.fetchFn ?? fetch;
  const timeoutMs = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const numResults = Math.min(
    Math.max(options.numResults ?? DEFAULT_RESULTS_PER_QUERY, 1),
    10,
  );

  const params = new URLSearchParams({
    engine: "google",
    q: query,
    num: String(numResults),
    api_key: apiKey,
  });

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  let response: Response;
  try {
    response = await fetchFn(`${SERPAPI_ENDPOINT}?${params.toString()}`, {
      method: "GET",
      headers: { Accept: "application/json" },
      signal: controller.signal,
    });
  } catch (err) {
    clearTimeout(timer);
    if (err instanceof DOMException && err.name === "AbortError") {
      return {
        ok: false,
        query,
        sources: [],
        errorCode: "TIMEOUT",
        errorMessage: "Search request timed out.",
      };
    }
    return {
      ok: false,
      query,
      sources: [],
      errorCode: "NETWORK_ERROR",
      errorMessage: "Search request failed due to a network error.",
    };
  } finally {
    clearTimeout(timer);
  }

  if (response.status === 429) {
    return {
      ok: false,
      query,
      sources: [],
      errorCode: "RATE_LIMITED",
      errorMessage: "Search provider rate limit reached.",
    };
  }

  if (!response.ok) {
    return {
      ok: false,
      query,
      sources: [],
      errorCode: "HTTP_ERROR",
      errorMessage: `Search provider returned HTTP ${response.status}.`,
    };
  }

  let data: {
    organic_results?: Array<{
      title?: unknown;
      link?: unknown;
      snippet?: unknown;
    }>;
  };
  try {
    data = await response.json();
  } catch {
    return {
      ok: false,
      query,
      sources: [],
      errorCode: "HTTP_ERROR",
      errorMessage: "Search provider returned malformed JSON.",
    };
  }

  const results = Array.isArray(data.organic_results)
    ? data.organic_results
    : [];
  const sources: DiscoveredSourceInput[] = [];

  for (const item of results) {
    if (typeof item.link !== "string") continue;
    const canonicalUrl = canonicalizeUrl(item.link);
    if (!canonicalUrl) continue;

    const title = typeof item.title === "string"
      ? item.title.trim().slice(0, 300)
      : "";
    const snippet = typeof item.snippet === "string"
      ? item.snippet.trim().slice(0, 600)
      : "";
    const { sourceKind, authorityTier, domain } = classifySourceAuthority(
      canonicalUrl,
      title,
      options.preferredOfficialUrl,
    );

    sources.push({
      url: item.link.trim(),
      canonicalUrl,
      domain,
      title,
      snippet,
      sourceKind,
      authorityTier,
      searchQuery: query,
    });
  }

  return { ok: true, query, sources };
}

/**
 * Deduplicates discovered sources by canonical URL and sorts them strictly by
 * authority tier (official government -> institution -> portal -> authority -> org -> supplementary).
 */
export function rankAndDeduplicateSources(
  sources: DiscoveredSourceInput[],
  maxSources = 8,
): DiscoveredSourceInput[] {
  const byCanonical = new Map<string, DiscoveredSourceInput>();
  for (const source of sources) {
    const existing = byCanonical.get(source.canonicalUrl);
    if (!existing || source.authorityTier < existing.authorityTier) {
      byCanonical.set(source.canonicalUrl, source);
    }
  }

  return [...byCanonical.values()]
    .sort((a, b) => a.authorityTier - b.authorityTier)
    .slice(0, maxSources);
}
