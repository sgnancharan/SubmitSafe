import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { resolveResumeAction } from "./resume-action";

describe("resolveResumeAction", () => {
  it("routes applications with zero confirmed requirements to Requirements", () => {
    const res = resolveResumeAction({
      id: "a1",
      confirmed_requirement_count: 0,
      document_count: 0,
      status: "draft",
    });
    assert.equal(res.tab, "requirements");
    assert.equal(res.label, "Review requirements");
  });

  it("routes stale verification runs to Readiness for revalidation", () => {
    const res = resolveResumeAction({
      id: "a2",
      confirmed_requirement_count: 4,
      document_count: 4,
      latest_run_is_stale: true,
      latest_overall_readiness: "ready",
      open_issue_count: 0,
    });
    assert.equal(res.tab, "analysis");
    assert.equal(res.label, "Revalidate application");
  });

  it("routes unresolved findings to Smart Fix", () => {
    const res = resolveResumeAction({
      id: "a3",
      confirmed_requirement_count: 4,
      document_count: 4,
      latest_run_is_stale: false,
      open_issue_count: 2,
    });
    assert.equal(res.tab, "fixes");
    assert.equal(res.label, "Review identified issues");
  });

  it("routes missing required documents to Checklist", () => {
    const res = resolveResumeAction({
      id: "a4",
      confirmed_requirement_count: 4,
      document_count: 2,
      latest_run_is_stale: false,
      open_issue_count: 0,
    });
    assert.equal(res.tab, "checklist");
    assert.equal(res.label, "Upload missing documents");
  });

  it("shows View latest report only on non-stale passing runs with zero open issues", () => {
    const res = resolveResumeAction({
      id: "a5",
      confirmed_requirement_count: 3,
      document_count: 3,
      latest_run_is_stale: false,
      latest_overall_readiness: "ready",
      latest_readiness_score: 96,
      open_issue_count: 0,
    });
    assert.equal(res.tab, "analysis");
    assert.equal(res.label, "View latest report");
  });

  it("falls back neutrally when detailed counts are unavailable", () => {
    const res = resolveResumeAction({ id: "a6" });
    assert.equal(res.tab, "checklist");
    assert.equal(res.label, "Continue application");
  });
});
