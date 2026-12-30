import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildDocumentAssistantQuestion,
  buildFindingAssistantQuestion,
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
