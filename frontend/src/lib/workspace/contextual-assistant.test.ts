import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildAssistantRequestHistory,
  buildDocumentAssistantQuestion,
  buildFindingAssistantQuestion,
  isAssistantResponseForActiveApp,
} from "./contextual-assistant";

describe("contextual-assistant question builders", () => {
  it("builds PII-safe obtain question for missing documents", () => {
    const q = buildDocumentAssistantQuestion({
      title: "Income certificate",
      status: "not_uploaded",
    });
    assert.match(q, /obtain/i);
    assert.match(q, /Income certificate/);
  });

  it("focuses on validity checks for flagged documents with validity guidance", () => {
    const q = buildDocumentAssistantQuestion({
      title: "Language certificate",
      status: "needs_correction",
      hasValidityGuidance: true,
    });
    assert.match(q, /validity/i);
    assert.match(q, /Language certificate/);
  });

  it("never suggests altering official records on name mismatch findings", () => {
    const q = buildFindingAssistantQuestion({ findingType: "name_mismatch" });
    assert.match(q, /name mismatch/i);
    assert.match(q, /without altering official records/i);
  });

  it("clamps extremely long document titles to ASSISTANT_QUESTION_MAX_LENGTH", () => {
    const q = buildDocumentAssistantQuestion({
      title: "X".repeat(2000),
      status: "not_uploaded",
    });
    assert.ok(q.length <= 1500);
  });
});

describe("assistant retry history & application switching guards", () => {
  it("excludes trailing unanswered user turn on retry while preserving normal history", () => {
    const turns = [
      { id: "u1", role: "user" as const, userText: "First question" },
      {
        id: "a1",
        role: "assistant" as const,
        assistantResponse: {
          id: "a1",
          answer: "First answer",
          confirmedFacts: [],
          verifiedOfficialGuidance: [],
          unverifiedStarterGuidance: [],
          aiSuggestions: [],
          cannotVerify: [],
          citedUrls: [],
          contextSummary: null,
          disclaimer: null,
        },
      },
      { id: "u2", role: "user" as const, userText: "Retry me" },
    ];

    const normalHistory = buildAssistantRequestHistory(turns);
    assert.equal(normalHistory.length, 3);
    assert.equal(normalHistory[2].content, "Retry me");

    const retryHistory = buildAssistantRequestHistory(turns, { isRetry: true });
    assert.equal(retryHistory.length, 2);
    assert.deepEqual(
      retryHistory.map((t) => t.content),
      ["First question", "First answer"],
    );
  });

  it("caps history to 6 turns and 1000 characters per turn", () => {
    const longTurns = Array.from({ length: 10 }, (_, idx) => ({
      id: `u${idx}`,
      role: "user" as const,
      userText: `${idx}-${"a".repeat(1200)}`,
    }));
    const history = buildAssistantRequestHistory(longTurns);
    assert.equal(history.length, 6);
    assert.equal(history[0].content.length, 1000);
    assert.match(history[0].content, /^4-/);
  });

  it("rejects late assistant responses after switching applications or superseding requests", () => {
    assert.equal(isAssistantResponseForActiveApp("app-1", "app-1", 3, 3), true);
    assert.equal(
      isAssistantResponseForActiveApp("app-2", "app-1", 3, 3),
      false,
    );
    assert.equal(
      isAssistantResponseForActiveApp("app-1", "app-1", 4, 3),
      false,
    );
  });
});
