/**
 * Frontend-only assistant types aligned to `origin/backend-dev` commit `7169dc5`
 * (`contracts/types.ts` & `contracts/openapi.yaml`).
 *
 * Mirrored locally here (instead of modifying shared `frontend/src/lib/api/edge-client.ts`)
 * until `origin/backend-dev` is synced and remote deployment of
 * `POST /functions/v1/assistant` is confirmed.
 */

export interface AssistantHistoryTurn {
  role: "user" | "assistant";
  content: string;
}

export interface AssistantRequest {
  applicationId: string;
  question: string;
  conversationHistory?: AssistantHistoryTurn[];
}

export interface AssistantContextSummary {
  confirmedRequirementCount: number;
  proposedRequirementCount: number;
  verifiedOfficialTemplateCount: number;
  starterUnverifiedTemplateCount: number;
  uploadedDocumentCount: number;
  hasActiveVerificationRun: boolean;
}

export interface AssistantResponseDto {
  applicationId: string;
  model: string;
  answer: string;
  confirmedFacts: string[];
  verifiedOfficialGuidance: string[];
  unverifiedStarterGuidance: string[];
  aiSuggestions: string[];
  cannotVerify: string[];
  citedUrls: string[];
  contextSummary: AssistantContextSummary;
  disclaimer: string;
}

export interface AssistantProvenanceViewModel {
  id: string;
  applicationId?: string;
  model?: string;
  answer: string;
  confirmedFacts: string[];
  verifiedOfficialGuidance: string[];
  unverifiedStarterGuidance: string[];
  aiSuggestions: string[];
  cannotVerify: string[];
  /** DB-allowlisted official source URLs returned as `string[]` by backend. */
  citedUrls: string[];
  contextSummary: AssistantContextSummary | null;
  disclaimer: string | null;
  /** Explicit flag for isolated synthetic preview fixtures. */
  isSyntheticFixture?: boolean;
}

export interface AssistantConversationTurn {
  id: string;
  role: "user" | "assistant";
  userText?: string;
  assistantResponse?: AssistantProvenanceViewModel;
}

export type AssistantServiceState =
  | "idle"
  | "loading"
  | "error"
  | "backend_unavailable";

export const ASSISTANT_QUESTION_MIN_LENGTH = 3;
export const ASSISTANT_QUESTION_MAX_LENGTH = 1500;
export const ASSISTANT_MAX_HISTORY_TURNS = 6;
export const ASSISTANT_MAX_HISTORY_TURN_CHARS = 1000;

/**
 * Defensive UI guard allowing only valid `https:` URLs to render as clickable
 * source links. Never fabricates or rewrites URLs.
 */
export function filterSafeCitedUrls(urls: readonly string[]): string[] {
  const unique = new Set<string>();
  for (const raw of urls) {
    if (typeof raw !== "string") {
      continue;
    }
    const trimmed = raw.trim();
    if (!trimmed) {
      continue;
    }
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === "https:") {
        unique.add(trimmed);
      }
    } catch {
      // Skip malformed URLs without throwing.
    }
  }
  return [...unique];
}

/**
 * Converts a verified `AssistantResponseDto` from `POST /functions/v1/assistant`
 * into the UI's `AssistantProvenanceViewModel`.
 */
export function toAssistantProvenanceViewModel(
  dto: AssistantResponseDto,
  id: string,
): AssistantProvenanceViewModel {
  return {
    id,
    applicationId: dto.applicationId,
    model: dto.model,
    answer: dto.answer,
    confirmedFacts: dto.confirmedFacts,
    verifiedOfficialGuidance: dto.verifiedOfficialGuidance,
    unverifiedStarterGuidance: dto.unverifiedStarterGuidance,
    aiSuggestions: dto.aiSuggestions,
    cannotVerify: dto.cannotVerify,
    citedUrls: filterSafeCitedUrls(dto.citedUrls),
    contextSummary: dto.contextSummary,
    disclaimer: dto.disclaimer,
    isSyntheticFixture: false,
  };
}
