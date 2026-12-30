import { ASSISTANT_QUESTION_MAX_LENGTH } from "./assistant-types";
import type { ChecklistStatus } from "./checklist-adapter";

/**
 * Generates concise, PII-safe contextual questions for the existing
 * `POST /functions/v1/assistant` composer (`question` text field only — never
 * invents unsupported `documentId` or `findingId` request properties).
 *
 * Guarantees:
 * - Never includes extracted field values, identity numbers, or storage paths.
 * - Never suggests altering official identity documents or certificates.
 * - Always respects `ASSISTANT_QUESTION_MAX_LENGTH` (`1500` chars).
 */
function clampQuestion(raw: string): string {
  const cleaned = raw.replace(/\s+/g, " ").trim();
  if (cleaned.length <= ASSISTANT_QUESTION_MAX_LENGTH) {
    return cleaned;
  }
  return cleaned.slice(0, ASSISTANT_QUESTION_MAX_LENGTH - 1).trimEnd() + "…";
}

export function buildDocumentAssistantQuestion(params: {
  title: string;
  status: ChecklistStatus;
  hasValidityGuidance?: boolean;
  acceptedFormatLabels?: readonly string[];
}): string {
  const name = params.title.trim() || "this document";

  if (params.status === "not_uploaded") {
    return clampQuestion(
      `How can I obtain the ${name} required for my application?`,
    );
  }

  if (params.status === "needs_correction" || params.status === "unable_to_verify") {
    if (params.hasValidityGuidance) {
      return clampQuestion(
        `What should I check about the validity and readability of my ${name}?`,
      );
    }
    return clampQuestion(
      `How can I safely resolve the issue flagged on my ${name} without altering official records?`,
    );
  }

  if (params.acceptedFormatLabels && params.acceptedFormatLabels.length > 0) {
    return clampQuestion(
      `Which file formats and preparation details apply to my ${name}?`,
    );
  }

  return clampQuestion(
    `What should I double-check before submitting my ${name}?`,
  );
}

export function buildFindingAssistantQuestion(params: {
  findingType: string;
  findingLabel?: string | null;
}): string {
  const type = params.findingType.trim().toLowerCase();

  if (type === "name_mismatch") {
    return clampQuestion(
      "How can I resolve the name mismatch identified in my documents without altering official records?",
    );
  }
  if (type === "date_of_birth_mismatch" || type === "dob_mismatch") {
    return clampQuestion(
      "How should I address a date of birth difference between my documents safely?",
    );
  }
  if (type === "missing_required_document" || type === "missing_document") {
    return clampQuestion(
      "What steps should I take to obtain and upload the missing required document?",
    );
  }
  if (type.includes("expired") || type.includes("validity")) {
    return clampQuestion(
      "What should I check about certificate validity and how do I request an updated official copy?",
    );
  }
  if (type.includes("format") || type.includes("unsupported")) {
    return clampQuestion(
      "Which file formats are accepted and how should I export a clean copy?",
    );
  }

  const label = params.findingLabel?.trim() || "this flagged issue";
  return clampQuestion(
    `How can I safely address "${label}" before submitting my application?`,
  );
}
