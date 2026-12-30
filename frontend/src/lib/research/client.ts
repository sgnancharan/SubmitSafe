import { EdgeFunctionError } from "@/lib/api/edge-client";
import { createClient } from "@/lib/supabase/client";
import { getSupabasePublicEnv } from "@/lib/supabase/env";
import type {
  ApplicationIntakeContext,
  IntakeConversationDto,
  IntakeFieldItem,
  ResearchBundleResponse,
  ResearchJobDto,
  ResearchRequirementDto,
  UserTrackingStatus,
} from "./types";

export interface RequestLifecycleOptions {
  signal?: AbortSignal;
  expectedUserId?: string;
}

async function getAuthHeaders(expectedUserId?: string): Promise<{
  baseUrl: string;
  headers: Record<string, string>;
  userId: string | null;
}> {
  const { url, anonKey } = getSupabasePublicEnv();
  const supabase = createClient();
  const { data } = await supabase.auth.getSession();
  const accessToken = data.session?.access_token;
  const sessionUserId = data.session?.user?.id ?? null;
  if (!accessToken) {
    throw new EdgeFunctionError(401, {
      code: "UNAUTHORIZED",
      message: "Your session has expired. Please sign in again.",
    });
  }
  if (expectedUserId && sessionUserId && sessionUserId !== expectedUserId) {
    throw new EdgeFunctionError(401, {
      code: "SESSION_CHANGED",
      message: "Your active account changed. Reloading your session.",
    });
  }

  return {
    baseUrl: `${url.replace(/\/+$/, "")}/functions/v1`,
    headers: {
      "Content-Type": "application/json",
      apikey: anonKey,
      Authorization: `Bearer ${accessToken}`,
    },
    userId: sessionUserId,
  };
}

async function requestJson<T>(
  path: string,
  init: RequestInit = {},
  expectedUserId?: string,
): Promise<{ status: number; data: T }> {
  const { baseUrl, headers } = await getAuthHeaders(expectedUserId);
  let response: Response;
  try {
    response = await fetch(`${baseUrl}${path}`, {
      ...init,
      headers: {
        ...headers,
        ...(init.headers ?? {}),
      },
    });
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      throw err;
    }
    throw new EdgeFunctionError(0, {
      code: "NETWORK_ERROR",
      message:
        "Unable to reach the research service. Check your connection and try again.",
    });
  }

  const contentType = response.headers.get("content-type") ?? "";
  let parsed: Record<string, unknown> | null = null;
  if (contentType.includes("application/json")) {
    try {
      parsed = (await response.json()) as Record<string, unknown>;
    } catch {
      parsed = null;
    }
  }

  if (!response.ok && response.status !== 202) {
    const errObj =
      parsed?.error && typeof parsed.error === "object"
        ? (parsed.error as {
            code?: string;
            message?: string;
            details?: unknown;
          })
        : null;
    throw new EdgeFunctionError(response.status, {
      code: errObj?.code ?? `HTTP_${response.status}`,
      message:
        errObj?.message ??
        (response.status === 404
          ? "Research backend function is not deployed yet."
          : "Request failed. Please try again."),
      details: errObj?.details,
    });
  }

  return { status: response.status, data: (parsed ?? {}) as T };
}

export async function sendIntakeChatMessage(
  params: {
    conversationId?: string | null;
    applicationId?: string | null;
    message?: string;
    contextOverride?: Partial<ApplicationIntakeContext>;
  },
  options: RequestLifecycleOptions = {},
): Promise<{
  conversation: IntakeConversationDto;
  ready_for_research: boolean;
  missing_fields: IntakeFieldItem[];
  optional_fields: IntakeFieldItem[];
  readiness_reason: string | null;
  followUpQuestions?: string[];
  whyMoreInfoMatters?: string | null;
}> {
  const { data } = await requestJson<{
    conversation: IntakeConversationDto;
    ready_for_research?: boolean;
    missing_fields?: IntakeFieldItem[];
    optional_fields?: IntakeFieldItem[];
    readiness_reason?: string | null;
    followUpQuestions?: string[];
    whyMoreInfoMatters?: string | null;
  }>(
    "/intake-chat",
    {
      method: "POST",
      body: JSON.stringify(params),
      signal: options.signal,
    },
    options.expectedUserId,
  );
  return {
    conversation: data.conversation,
    ready_for_research:
      typeof data.ready_for_research === "boolean"
        ? data.ready_for_research
        : Boolean(data.conversation?.ready_for_research),
    missing_fields: Array.isArray(data.missing_fields)
      ? data.missing_fields
      : Array.isArray(data.conversation?.missing_fields)
        ? data.conversation.missing_fields
        : [],
    optional_fields: Array.isArray(data.optional_fields)
      ? data.optional_fields
      : [],
    readiness_reason:
      typeof data.readiness_reason === "string"
        ? data.readiness_reason
        : null,
    followUpQuestions: data.followUpQuestions,
    whyMoreInfoMatters: data.whyMoreInfoMatters,
  };
}

export async function fetchIntakeConversations(
  options: RequestLifecycleOptions = {},
): Promise<IntakeConversationDto[]> {
  const { data } = await requestJson<{ conversations?: IntakeConversationDto[] }>(
    "/intake-chat",
    { method: "GET", signal: options.signal },
    options.expectedUserId,
  );
  return Array.isArray(data.conversations) ? data.conversations : [];
}

export async function fetchResearchHistory(
  options: RequestLifecycleOptions = {},
): Promise<{
  jobs: ResearchJobDto[];
  missingProviders: string[];
}> {
  const { data } = await requestJson<{
    jobs?: ResearchJobDto[];
    missingProviders?: string[];
  }>("/research", { method: "GET", signal: options.signal }, options.expectedUserId);
  return {
    jobs: Array.isArray(data.jobs) ? data.jobs : [],
    missingProviders: Array.isArray(data.missingProviders)
      ? data.missingProviders
      : [],
  };
}

export async function fetchResearchJob(
  jobId: string,
  options: RequestLifecycleOptions = {},
): Promise<ResearchBundleResponse> {
  const { data } = await requestJson<ResearchBundleResponse>(
    `/research?jobId=${encodeURIComponent(jobId)}`,
    { method: "GET", signal: options.signal },
    options.expectedUserId,
  );
  return data;
}

export async function startResearchJob(
  params: {
    conversationId?: string | null;
    applicationId?: string | null;
    intakeContext?: ApplicationIntakeContext;
    forceRefresh?: boolean;
  },
  options: RequestLifecycleOptions = {},
): Promise<{ status: number; bundle: ResearchBundleResponse }> {
  const { status, data } = await requestJson<ResearchBundleResponse>(
    "/research/start",
    {
      method: "POST",
      body: JSON.stringify(params),
      signal: options.signal,
    },
    options.expectedUserId,
  );
  return { status, bundle: data };
}

export async function runResearchStep(
  jobId: string,
  options: RequestLifecycleOptions = {},
): Promise<{ status: number; bundle: ResearchBundleResponse }> {
  const { status, data } = await requestJson<ResearchBundleResponse>(
    "/research/step",
    {
      method: "POST",
      body: JSON.stringify({ jobId }),
      signal: options.signal,
    },
    options.expectedUserId,
  );
  return { status, bundle: data };
}

export async function updateResearchRequirementTracking(
  params: {
    requirementId: string;
    userTrackingStatus: UserTrackingStatus;
  },
  options: RequestLifecycleOptions = {},
): Promise<ResearchRequirementDto> {
  const { data } = await requestJson<{ requirement: ResearchRequirementDto }>(
    "/research/requirements/status",
    {
      method: "POST",
      body: JSON.stringify(params),
      signal: options.signal,
    },
    options.expectedUserId,
  );
  return data.requirement;
}

import type {
  DocumentMatchResultDto,
  HonestReadinessSummaryDto,
} from "@/lib/workspace/document-matching";

export interface PromotedRequirementLink {
  researchRequirementId: string;
  applicationRequirementId: string;
  code: string;
}

export async function promoteResearchToApplication(params: {
  jobId: string;
  applicationId: string;
  requirementIds?: string[];
}): Promise<{
  promotedCount: number;
  newlyImportedCount?: number;
  skippedExistingCount?: number;
  boundApplicationId?: string;
  links: PromotedRequirementLink[];
}> {
  const { data } = await requestJson<{
    promotedCount: number;
    newlyImportedCount?: number;
    skippedExistingCount?: number;
    boundApplicationId?: string;
    links?: PromotedRequirementLink[];
  }>("/research/promote", {
    method: "POST",
    body: JSON.stringify(params),
  });
  return {
    promotedCount: data.promotedCount ?? 0,
    newlyImportedCount:
      typeof data.newlyImportedCount === "number"
        ? data.newlyImportedCount
        : undefined,
    skippedExistingCount:
      typeof data.skippedExistingCount === "number"
        ? data.skippedExistingCount
        : undefined,
    boundApplicationId:
      typeof data.boundApplicationId === "string"
        ? data.boundApplicationId
        : undefined,
    links: Array.isArray(data.links) ? data.links : [],
  };
}

export async function matchApplicationDocuments(
  applicationId: string,
): Promise<{
  matches: DocumentMatchResultDto[];
  readiness: HonestReadinessSummaryDto;
  persisted: boolean;
}> {
  const { data } = await requestJson<{
    matches: DocumentMatchResultDto[];
    readiness: HonestReadinessSummaryDto;
    persisted: boolean;
  }>("/research/match", {
    method: "POST",
    body: JSON.stringify({ applicationId }),
  });
  return data;
}

export async function confirmDocumentMatch(params: {
  documentId: string;
  applicationRequirementId: string;
  decision: "confirm" | "reject" | "reset";
}): Promise<{
  match: {
    document_id: string;
    application_requirement_id: string;
    match_status: DocumentMatchResultDto["matchStatus"];
    is_user_confirmed: boolean;
    confirmed_at: string | null;
    lifecycle_stage: DocumentMatchResultDto["lifecycleStage"];
    match_reason: string;
  };
  decision: "confirm" | "reject" | "reset";
  authenticityNotice: string;
}> {
  const { data } = await requestJson<{
    match: {
      document_id: string;
      application_requirement_id: string;
      match_status: DocumentMatchResultDto["matchStatus"];
      is_user_confirmed: boolean;
      confirmed_at: string | null;
      lifecycle_stage: DocumentMatchResultDto["lifecycleStage"];
      match_reason: string;
    };
    decision: "confirm" | "reject" | "reset";
    authenticityNotice: string;
  }>("/research/matches/confirm", {
    method: "POST",
    body: JSON.stringify(params),
  });
  return data;
}

export interface ReplacementEdgeDto {
  oldDocumentId: string;
  oldFilename: string;
  newDocumentId: string;
  newFilename: string | null;
  newDocumentStatus: string | null;
  replacedAt: string | null;
  missingTarget: boolean;
}

export interface ReplacementChainDto {
  originalDocumentId: string;
  activeDocumentId: string | null;
  activeDocumentStatus: string | null;
  links: ReplacementEdgeDto[];
  hasCycle: boolean;
  hasMissingTarget: boolean;
}

export async function fetchReplacementHistory(applicationId: string): Promise<{
  applicationId: string;
  chains: ReplacementChainDto[];
  hasCyclesDetected: boolean;
}> {
  const { data } = await requestJson<{
    applicationId: string;
    chains?: ReplacementChainDto[];
    hasCyclesDetected?: boolean;
  }>(`/research/replacements?applicationId=${encodeURIComponent(applicationId)}`, {
    method: "GET",
  });
  return {
    applicationId: data.applicationId ?? applicationId,
    chains: Array.isArray(data.chains) ? data.chains : [],
    hasCyclesDetected: Boolean(data.hasCyclesDetected),
  };
}

export async function replaceDocumentPreservingHistory(params: {
  applicationId: string;
  oldDocumentId: string;
  newDocumentId: string;
}): Promise<{
  replaced: boolean;
  alreadyReplaced?: boolean;
  oldDocumentId: string;
  newDocumentId: string;
  replacedAt: string;
  newDocumentStatus: string;
  historyPreserved: boolean;
}> {
  const { data } = await requestJson<{
    replaced: boolean;
    alreadyReplaced?: boolean;
    oldDocumentId: string;
    newDocumentId: string;
    replacedAt: string;
    newDocumentStatus: string;
    historyPreserved: boolean;
  }>("/research/replace", {
    method: "POST",
    body: JSON.stringify(params),
  });
  return data;
}
