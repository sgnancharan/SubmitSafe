import type { SupabaseClient } from "@supabase/supabase-js";
import { type AuthResult, requireAuthenticatedUser } from "../_shared/auth.ts";
import { handleCorsPreflight } from "../_shared/cors.ts";
import {
  type GeminiClientDeps,
  GeminiRequestError,
  generateStructuredJson,
} from "../_shared/gemini_client.ts";
import {
  enforceGeminiRateLimit,
  type RateLimitEnforceFn,
} from "../_shared/rate_limit.ts";
import {
  APPLICATION_CATEGORIES,
  type ApplicationCategorySlug,
  type ApplicationIntakeContext,
  getCategoryDefinition,
  type IntakeFieldKey,
} from "../_shared/research_types.ts";
import { errorResponse, jsonResponse } from "../_shared/response.ts";
import { createServiceRoleClient } from "../_shared/service_client.ts";
import { isValidUuid, parseJsonBody } from "../_shared/validation.ts";

export interface IntakeChatHandlerDeps {
  authenticateFn?: (req: Request) => Promise<AuthResult>;
  serviceClientFactory?: () => SupabaseClient;
  rateLimitFn?: RateLimitEnforceFn;
  gemini?: GeminiClientDeps;
}

interface ChatMessage {
  role: "user" | "assistant";
  content: string;
  createdAt: string;
}

const MAX_MESSAGE_CHARS = 1500;
const MAX_STORED_MESSAGES = 24;
const CATEGORY_SLUGS = new Set<string>(
  APPLICATION_CATEGORIES.map((c) => c.slug),
);

const INTAKE_FIELD_LABELS: Record<IntakeFieldKey, string> = {
  applicationName: "Exact application / program name",
  organization: "University, department, or issuing organization",
  country: "Country",
  stateOrRegion: "State / region",
  educationLevel: "Current education level",
  courseOrRole: "Course, major, or target role",
  academicYearOrCycle: "Academic year or application cycle",
  officialUrl: "Official application link (if you already have it)",
  specialCircumstances: "Special eligibility circumstances",
};

const INTAKE_EXTRACTION_SCHEMA = {
  type: "OBJECT",
  properties: {
    reply: { type: "STRING" },
    categorySlug: { type: "STRING" },
    extractedFields: {
      type: "OBJECT",
      properties: {
        applicationName: { type: "STRING", nullable: true },
        organization: { type: "STRING", nullable: true },
        country: { type: "STRING", nullable: true },
        stateOrRegion: { type: "STRING", nullable: true },
        educationLevel: { type: "STRING", nullable: true },
        courseOrRole: { type: "STRING", nullable: true },
        academicYearOrCycle: { type: "STRING", nullable: true },
        officialUrl: { type: "STRING", nullable: true },
        specialCircumstances: { type: "STRING", nullable: true },
      },
    },
    readyForResearch: { type: "BOOLEAN" },
    missingFields: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          key: { type: "STRING" },
          label: { type: "STRING" },
        },
        required: ["key", "label"],
      },
    },
    optionalFields: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          key: { type: "STRING" },
          label: { type: "STRING" },
        },
        required: ["key", "label"],
      },
    },
    readinessReason: { type: "STRING" },
    followUpQuestions: { type: "ARRAY", items: { type: "STRING" } },
    whyMoreInfoMatters: { type: "STRING", nullable: true },
  },
  required: [
    "reply",
    "categorySlug",
    "extractedFields",
    "readyForResearch",
    "missingFields",
    "optionalFields",
    "readinessReason",
    "followUpQuestions",
  ],
};

export interface IntakeFieldItem {
  key: string;
  label: string;
}

export interface StructuredIntakeReadiness {
  readyForResearch: boolean;
  missingFields: IntakeFieldItem[];
  optionalFields: IntakeFieldItem[];
  readinessReason: string;
}

interface AiReadinessDecision {
  readyForResearch?: boolean;
  missingFields?: unknown;
  optionalFields?: unknown;
  readinessReason?: unknown;
  followUpQuestions?: unknown;
}

function normalizeFieldList(raw: unknown): IntakeFieldItem[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: IntakeFieldItem[] = [];
  for (const item of raw) {
    if (typeof item === "string") {
      const key = item.trim();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      out.push({
        key,
        label: INTAKE_FIELD_LABELS[key as IntakeFieldKey] ?? key,
      });
      continue;
    }
    if (item && typeof item === "object") {
      const obj = item as { key?: unknown; label?: unknown };
      const key = sanitizeString(obj.key, 64);
      const label = sanitizeString(obj.label, 120) ??
        (key ? INTAKE_FIELD_LABELS[key as IntakeFieldKey] ?? key : undefined);
      if (!key || !label || seen.has(key)) continue;
      seen.add(key);
      out.push({ key, label });
    }
  }
  return out;
}

function sanitizeString(value: unknown, maxLen: number): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  return trimmed.slice(0, maxLen);
}

function sanitizeOptionalHttpsUrl(value: unknown): string | undefined {
  const raw = sanitizeString(value, 500);
  if (!raw) return undefined;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return parsed.toString();
    }
  } catch {
    return undefined;
  }
  return undefined;
}

/**
 * Merges newly extracted fields onto existing intake context so users never
 * lose prior answers and can explicitly correct previous values.
 */
export function mergeIntakeContext(
  existing: ApplicationIntakeContext,
  patch: Record<string, unknown>,
  rawCategory: unknown,
): ApplicationIntakeContext {
  const categorySlug = typeof rawCategory === "string" &&
      CATEGORY_SLUGS.has(rawCategory)
    ? (rawCategory as ApplicationCategorySlug)
    : existing.categorySlug ?? "other-application";

  const next: ApplicationIntakeContext = {
    ...existing,
    categorySlug,
  };

  const fields: IntakeFieldKey[] = [
    "applicationName",
    "organization",
    "country",
    "stateOrRegion",
    "educationLevel",
    "courseOrRole",
    "academicYearOrCycle",
    "specialCircumstances",
  ];

  for (const field of fields) {
    const cleaned = sanitizeString(patch[field], 240);
    if (cleaned !== undefined) {
      next[field] = cleaned;
    }
  }

  const cleanedUrl = sanitizeOptionalHttpsUrl(patch.officialUrl);
  if (cleanedUrl !== undefined) {
    next.officialUrl = cleanedUrl;
  }

  return next;
}

/**
 * Evaluates structured intake readiness for `contextOverride` edits (which
 * always invalidate prior AI readiness until reassessed in conversation).
 */
export function evaluateIntakeReadiness(
  context: ApplicationIntakeContext,
): {
  missingFields: Array<{ key: IntakeFieldKey; label: string }>;
  readyForResearch: boolean;
} {
  const requiredCore: IntakeFieldKey[] = ["applicationName"];
  if (!context.officialUrl || context.officialUrl.trim().length === 0) {
    requiredCore.push("country");
  }

  const missingFields = requiredCore
    .filter((key) => !context[key] || context[key]!.trim().length === 0)
    .map((key) => ({ key, label: INTAKE_FIELD_LABELS[key] }));

  return {
    missingFields,
    readyForResearch: false,
  };
}

/**
 * Resolves the authoritative structured readiness signal combining the AI's
 * explicit `readyForResearch` decision with minimum technical constraints.
 *
 * Guarantees:
 * - Never returns `readyForResearch: true` if the AI explicitly returned `false`,
 *   listed any `missingFields`, or asked any `followUpQuestions`.
 * - Never forces `stateOrRegion` for national applications (e.g., PAN card)
 *   when the AI determines it is unnecessary.
 * - Always blocks readiness if `applicationName` (< 2 chars) or `country`
 *   (without `officialUrl`) is missing so `/research/start` cannot fail.
 */
export function resolveStructuredIntakeReadiness(
  context: ApplicationIntakeContext,
  aiDecision: AiReadinessDecision,
): StructuredIntakeReadiness {
  const missingFields = normalizeFieldList(aiDecision.missingFields);
  const optionalFields = normalizeFieldList(aiDecision.optionalFields);
  const followUps = Array.isArray(aiDecision.followUpQuestions)
    ? aiDecision.followUpQuestions.filter((q): q is string =>
      typeof q === "string" && q.trim().length > 0
    )
    : [];
  const rawReason = sanitizeString(aiDecision.readinessReason, 320);

  const hasAppName = typeof context.applicationName === "string" &&
    context.applicationName.trim().length >= 2;
  const hasCountry = typeof context.country === "string" &&
    context.country.trim().length > 0;
  const hasOfficialUrl = typeof context.officialUrl === "string" &&
    context.officialUrl.trim().length > 0;

  // Minimum technical blockers required by /research/start.
  if (!hasAppName && !missingFields.some((f) => f.key === "applicationName")) {
    missingFields.unshift({
      key: "applicationName",
      label: INTAKE_FIELD_LABELS.applicationName,
    });
  }
  if (
    !hasCountry &&
    !hasOfficialUrl &&
    !missingFields.some((f) => f.key === "country")
  ) {
    missingFields.push({
      key: "country",
      label: INTAKE_FIELD_LABELS.country,
    });
  }

  // Drop optional fields that are already populated or also listed as missing.
  const missingKeys = new Set(missingFields.map((f) => f.key));
  const filteredOptional = optionalFields.filter((f) =>
    !missingKeys.has(f.key) &&
    !(typeof (context as Record<string, string | undefined>)[f.key] ===
        "string" &&
      ((context as Record<string, string | undefined>)[f.key] ?? "").trim()
        .length > 0)
  );

  const aiSaysReady = aiDecision.readyForResearch === true;
  const readyForResearch = aiSaysReady &&
    missingFields.length === 0 &&
    followUps.length === 0;

  let readinessReason = rawReason ?? "";
  if (!readyForResearch && !readinessReason) {
    readinessReason = missingFields.length > 0
      ? `Still need: ${missingFields.map((f) => f.label).join(", ")}.`
      : "More clarification is needed before searching official sources.";
  } else if (readyForResearch && !readinessReason) {
    readinessReason =
      "All details needed to search official sources have been confirmed.";
  }

  if (aiSaysReady && !readyForResearch) {
    const needed = missingFields.map((f) => f.label).join(", ");
    readinessReason = needed
      ? `Need clarification before researching: ${needed}.`
      : "Please answer the follow-up question before starting research.";
  }

  return {
    readyForResearch,
    missingFields,
    optionalFields: filteredOptional,
    readinessReason,
  };
}

function buildConversationTitle(context: ApplicationIntakeContext): string {
  const base = context.applicationName?.trim() ||
    getCategoryDefinition(context.categorySlug).label;
  const loc = context.stateOrRegion || context.country;
  return (loc ? `${base} — ${loc}` : base).slice(0, 180);
}

/**
 * Authenticated AI Application Intake Chatbot endpoint.
 * Routes:
 *   GET  /intake-chat?conversationId=<uuid>  -> fetch own conversation(s)
 *   POST /intake-chat                        -> send message / update context
 */
export async function handleIntakeChatRequest(
  req: Request,
  deps: IntakeChatHandlerDeps = {},
): Promise<Response> {
  const preflight = handleCorsPreflight(req);
  if (preflight) return preflight;

  const authenticate = deps.authenticateFn ?? requireAuthenticatedUser;
  const authResult = await authenticate(req);
  if (!authResult.ok) return authResult.response;
  const auth = authResult.context;

  const serviceClient =
    (deps.serviceClientFactory ?? createServiceRoleClient)();

  if (req.method === "GET") {
    const url = new URL(req.url);
    const conversationId = url.searchParams.get("conversationId");

    if (conversationId) {
      if (!isValidUuid(conversationId)) {
        return errorResponse(
          req,
          "INVALID_ID",
          "conversationId must be a valid UUID.",
          400,
        );
      }

      const { data, error } = await auth.supabase
        .from("application_conversations")
        .select("*")
        .eq("id", conversationId)
        .eq("user_id", auth.userId)
        .maybeSingle();

      if (error) {
        return errorResponse(
          req,
          "DB_ERROR",
          "Unable to load conversation.",
          500,
        );
      }
      if (!data) {
        return errorResponse(req, "NOT_FOUND", "Conversation not found.", 404);
      }
      return jsonResponse(req, { conversation: data }, 200);
    }

    const { data, error } = await auth.supabase
      .from("application_conversations")
      .select(
        "id, title, category_slug, intake_context, missing_fields, ready_for_research, status, updated_at",
      )
      .eq("user_id", auth.userId)
      .order("updated_at", { ascending: false })
      .limit(15);

    if (error) {
      return errorResponse(
        req,
        "DB_ERROR",
        "Unable to load conversations.",
        500,
      );
    }

    return jsonResponse(req, { conversations: data ?? [] }, 200);
  }

  if (req.method !== "POST") {
    return errorResponse(
      req,
      "METHOD_NOT_ALLOWED",
      `Method ${req.method} is not allowed. Use GET or POST.`,
      405,
    );
  }

  const parsed = await parseJsonBody<Record<string, unknown>>(req);
  if (!parsed.ok) return parsed.response;

  const message = sanitizeString(parsed.data.message, MAX_MESSAGE_CHARS);
  const rawConvId = parsed.data.conversationId;
  const rawAppId = parsed.data.applicationId;
  const contextPatch = parsed.data.contextOverride &&
      typeof parsed.data.contextOverride === "object"
    ? (parsed.data.contextOverride as Record<string, unknown>)
    : null;

  if (!message && !contextPatch) {
    return errorResponse(
      req,
      "VALIDATION_ERROR",
      "Provide a message or contextOverride update.",
      400,
    );
  }

  type ExistingConversationRow = {
    id: string;
    intake_context: ApplicationIntakeContext;
    messages: ChatMessage[];
    application_id: string | null;
  };
  let existingConv: ExistingConversationRow | null = null;

  if (rawConvId !== undefined && rawConvId !== null) {
    if (!isValidUuid(rawConvId)) {
      return errorResponse(
        req,
        "INVALID_ID",
        "conversationId must be a valid UUID.",
        400,
      );
    }
    const { data, error } = await auth.supabase
      .from("application_conversations")
      .select("id, intake_context, messages, application_id")
      .eq("id", rawConvId)
      .eq("user_id", auth.userId)
      .maybeSingle();

    if (error || !data) {
      return errorResponse(req, "NOT_FOUND", "Conversation not found.", 404);
    }
    existingConv = data as ExistingConversationRow;
  }

  let verifiedAppId: string | null = existingConv?.application_id ?? null;
  if (rawAppId !== undefined && rawAppId !== null) {
    if (!isValidUuid(rawAppId)) {
      return errorResponse(
        req,
        "INVALID_ID",
        "applicationId must be a valid UUID.",
        400,
      );
    }
    const { data: app } = await auth.supabase
      .from("applications")
      .select("id")
      .eq("id", rawAppId)
      .eq("user_id", auth.userId)
      .maybeSingle();
    if (!app) {
      return errorResponse(req, "NOT_FOUND", "Application not found.", 404);
    }
    verifiedAppId = app.id;
  }

  const baseContext: ApplicationIntakeContext = existingConv?.intake_context ??
    {};
  const priorMessages: ChatMessage[] = Array.isArray(existingConv?.messages)
    ? existingConv!.messages
    : [];

  // Allow direct structured edits (corrections) without spending a Gemini call.
  // Any context edit invalidates the previous AI readiness decision until reassessed.
  if (!message && contextPatch) {
    const updatedContext = mergeIntakeContext(
      baseContext,
      contextPatch,
      contextPatch.categorySlug,
    );
    const readiness = evaluateIntakeReadiness(updatedContext);
    const readinessReason =
      "Application details were updated. Send a message so I can confirm readiness before starting research.";
    const title = buildConversationTitle(updatedContext);

    if (existingConv) {
      const { data: updated, error } = await serviceClient
        .from("application_conversations")
        .update({
          title,
          category_slug: updatedContext.categorySlug ?? "other-application",
          intake_context: updatedContext,
          missing_fields: readiness.missingFields,
          ready_for_research: false,
        })
        .eq("id", existingConv.id)
        .eq("user_id", auth.userId)
        .select("*")
        .single();

      if (error) {
        return errorResponse(req, "DB_ERROR", "Unable to update context.", 500);
      }
      return jsonResponse(
        req,
        {
          conversation: updated,
          ready_for_research: false,
          missing_fields: readiness.missingFields,
          optional_fields: [],
          readiness_reason: readinessReason,
          followUpQuestions: [],
          whyMoreInfoMatters: null,
        },
        200,
      );
    }

    const { data: created, error } = await serviceClient
      .from("application_conversations")
      .insert({
        user_id: auth.userId,
        application_id: verifiedAppId,
        title,
        category_slug: updatedContext.categorySlug ?? "other-application",
        intake_context: updatedContext,
        messages: [],
        missing_fields: readiness.missingFields,
        ready_for_research: false,
      })
      .select("*")
      .single();

    if (error) {
      return errorResponse(
        req,
        "DB_ERROR",
        "Unable to create conversation.",
        500,
      );
    }
    return jsonResponse(
      req,
      {
        conversation: created,
        ready_for_research: false,
        missing_fields: readiness.missingFields,
        optional_fields: [],
        readiness_reason: readinessReason,
        followUpQuestions: [],
        whyMoreInfoMatters: null,
      },
      201,
    );
  }

  // Charge Gemini rate limit only when invoking Gemini.
  const rateLimitFn = deps.rateLimitFn ?? enforceGeminiRateLimit;
  const blocked = await rateLimitFn(
    req,
    serviceClient,
    auth.userId,
    "gemini_assistant",
  );
  if (blocked) return blocked;

  const systemInstruction = [
    "You are SUBMITSAFE's friendly, concise application intake assistant.",
    "Goal: Understand what official application the user wants to prepare for, extract structured fields, ask ONLY genuinely necessary follow-up questions, and return an explicit structured readiness decision.",
    `Valid categorySlug values: ${
      APPLICATION_CATEGORIES.map((c) => c.slug).join(", ")
    }.`,
    "RULES:",
    "1. NEVER repeat questions for information already present in existingContext or priorMessages.",
    "2. NEVER invent application requirements, deadlines, fees, URLs, or personal eligibility facts.",
    "3. If the user corrects an earlier answer, return the corrected value in extractedFields and reassess readiness from scratch.",
    "4. Category-specific rules: Do NOT require stateOrRegion for national/central applications (e.g., PAN card, Passport, Aadhaar, GST, national exams, visas) when state is genuinely unnecessary. Put non-blocking helpful fields in optionalFields instead.",
    "5. Set readyForResearch: true ONLY when you have enough details to research official sources AND missingFields is empty AND followUpQuestions is empty.",
    "6. Set readyForResearch: false whenever ANY clarification is still needed. List blocking items in missingFields and ask at most 2 focused followUpQuestions.",
    "7. Your reply text and readyForResearch MUST strictly agree: when readyForResearch is false, NEVER tell the user to click 'Research requirements' — ask the missing clarification clearly instead. When readyForResearch is true, confirm concisely that they can click 'Research requirements'.",
    "8. Always provide a concise readinessReason explaining why research is or is not ready.",
  ].join("\n");

  const prompt = JSON.stringify({
    existingContext: baseContext,
    recentHistory: priorMessages.slice(-8),
    userMessage: message,
  });

  let aiOutput: {
    reply: string;
    categorySlug?: string;
    extractedFields?: Record<string, unknown>;
    readyForResearch?: boolean;
    missingFields?: unknown;
    optionalFields?: unknown;
    readinessReason?: string;
    followUpQuestions?: string[];
    whyMoreInfoMatters?: string | null;
  };

  try {
    const geminiRes = await generateStructuredJson<{
      reply: string;
      categorySlug?: string;
      extractedFields?: Record<string, unknown>;
      readyForResearch?: boolean;
      missingFields?: unknown;
      optionalFields?: unknown;
      readinessReason?: string;
      followUpQuestions?: string[];
      whyMoreInfoMatters?: string | null;
    }>(
      {
        systemInstruction,
        prompt,
        responseSchema: INTAKE_EXTRACTION_SCHEMA,
        temperature: 0.2,
        maxOutputTokens: 1024,
      },
      deps.gemini,
    );
    aiOutput = geminiRes.data;
  } catch (err) {
    if (err instanceof GeminiRequestError) {
      if (err.kind === "timeout") {
        return errorResponse(
          req,
          "ASSISTANT_TIMEOUT",
          "The intake assistant took too long to respond. Please retry your message.",
          504,
          { retryable: true },
        );
      }
      if (err.status === 429) {
        return errorResponse(
          req,
          "RATE_LIMITED",
          "The AI service is temporarily rate limited. Wait briefly and try again.",
          429,
          { retryable: true },
        );
      }
      if (err.status === 401 || err.status === 403 || err.status === 404) {
        return errorResponse(
          req,
          "AI_NOT_CONFIGURED",
          "The AI model configuration could not be verified on the server. No changes were saved.",
          502,
          { retryable: false },
        );
      }
    }
    return errorResponse(
      req,
      "ASSISTANT_UNAVAILABLE",
      "The intake assistant is temporarily unavailable. Please try again shortly.",
      502,
      { retryable: true },
    );
  }

  const mergedContext = mergeIntakeContext(
    contextPatch
      ? mergeIntakeContext(baseContext, contextPatch, contextPatch.categorySlug)
      : baseContext,
    aiOutput.extractedFields ?? {},
    aiOutput.categorySlug,
  );
  const rawFollowUps = Array.isArray(aiOutput.followUpQuestions)
    ? aiOutput.followUpQuestions.filter((q): q is string =>
      typeof q === "string" && q.trim().length > 0
    ).slice(0, 3)
    : [];
  const readiness = resolveStructuredIntakeReadiness(mergedContext, {
    readyForResearch: aiOutput.readyForResearch,
    missingFields: aiOutput.missingFields,
    optionalFields: aiOutput.optionalFields,
    readinessReason: aiOutput.readinessReason,
    followUpQuestions: rawFollowUps,
  });
  const title = buildConversationTitle(mergedContext);

  // Enforce strict agreement between structured readiness and assistant reply:
  // if the AI claimed readyForResearch: true while structured readiness is false,
  // ask for the missing clarification instead.
  let assistantReply = (aiOutput.reply ||
    "Got it — I've updated your application details.").trim().slice(0, 2000);
  if (aiOutput.readyForResearch === true && !readiness.readyForResearch) {
    const missingText = readiness.missingFields.map((f) => f.label).join(", ");
    assistantReply = missingText
      ? `Before I can research official requirements, could you please share: ${missingText}?`
      : rawFollowUps[0] ??
        "Before I can research official requirements, could you clarify a bit more about your application?";
  }

  const now = new Date().toISOString();
  const nextMessages: ChatMessage[] = [
    ...priorMessages,
    { role: "user" as const, content: message!, createdAt: now },
    {
      role: "assistant" as const,
      content: assistantReply,
      createdAt: new Date().toISOString(),
    },
  ].slice(-MAX_STORED_MESSAGES);

  const dbPayload = {
    title,
    category_slug: mergedContext.categorySlug ?? "other-application",
    intake_context: mergedContext,
    messages: nextMessages,
    missing_fields: readiness.missingFields,
    ready_for_research: readiness.readyForResearch,
    application_id: verifiedAppId,
  };

  const result = existingConv
    ? await serviceClient
      .from("application_conversations")
      .update(dbPayload)
      .eq("id", existingConv.id)
      .eq("user_id", auth.userId)
      .select("*")
      .single()
    : await serviceClient
      .from("application_conversations")
      .insert({ user_id: auth.userId, ...dbPayload })
      .select("*")
      .single();

  if (result.error || !result.data) {
    return errorResponse(
      req,
      "DB_ERROR",
      "Unable to save conversation state.",
      500,
    );
  }

  return jsonResponse(
    req,
    {
      conversation: result.data,
      ready_for_research: readiness.readyForResearch,
      missing_fields: readiness.missingFields,
      optional_fields: readiness.optionalFields,
      readiness_reason: readiness.readinessReason,
      followUpQuestions: readiness.readyForResearch ? [] : rawFollowUps,
      whyMoreInfoMatters: aiOutput.whyMoreInfoMatters ?? null,
    },
    existingConv ? 200 : 201,
  );
}
