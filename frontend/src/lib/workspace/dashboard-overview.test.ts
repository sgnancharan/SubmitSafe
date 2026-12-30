import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildDashboardOverview,
  classifyApplicationStatus,
  formatPendingActionCount,
} from "./dashboard-overview";
import type { ApplicationSummary } from "./server-queries";

const BASE: ApplicationSummary = {
  id: "base",
  application_type_id: "t-1",
  application_type_name: "Scholarship application",
  title: "Base App",
  status: "draft",
  created_at: "2026-12-20T10:00:00Z",
  updated_at: "2026-12-29T10:00:00Z",
};

describe("classifyApplicationStatus", () => {
  it("handles zero confirmed requirements honestly without 0% or Ready", () => {
    const res = classifyApplicationStatus({
      ...BASE,
      id: "custom",
      title: "Custom guideline check",
      application_type_name: "Custom guideline check",
      confirmed_requirement_count: 0,
      starter_template_count: 4,
      document_count: 0,
      status: "draft",
    });
    assert.equal(res.hasZeroConfirmedRequirements, true);
    assert.equal(res.uploadRatioLabel, "—");
    assert.equal(res.subtitle, "Review requirements");
    assert.equal(res.isStrictlyReady, false);
    assert.equal(res.label, "Draft");
  });

  it("never classifies stale runs as Ready", () => {
    const res = classifyApplicationStatus({
      ...BASE,
      status: "ready",
      latest_overall_readiness: "ready",
      latest_run_is_stale: true,
      confirmed_requirement_count: 4,
      document_count: 4,
      blocking_issue_count: 0,
    });
    assert.equal(res.isStrictlyReady, false);
    assert.equal(res.key, "stale");
    assert.equal(res.label, "Needs revalidation");
  });

  it("never classifies blocking findings as Ready", () => {
    const res = classifyApplicationStatus({
      ...BASE,
      status: "ready",
      latest_overall_readiness: "ready",
      latest_run_is_stale: false,
      confirmed_requirement_count: 4,
      document_count: 4,
      blocking_issue_count: 1,
      warning_issue_count: 0,
    });
    assert.equal(res.isStrictlyReady, false);
    assert.equal(res.label, "Needs attention");
    assert.equal(res.findingNote, "1 blocking");
  });

  it("preserves Ready and distinguishes non-blocking warnings/advisories", () => {
    const withAdvisory = classifyApplicationStatus({
      ...BASE,
      status: "ready",
      latest_overall_readiness: "ready",
      latest_run_is_stale: false,
      confirmed_requirement_count: 4,
      document_count: 4,
      blocking_issue_count: 0,
      warning_issue_count: 0,
      info_issue_count: 1,
    });
    assert.equal(withAdvisory.isStrictlyReady, true);
    assert.equal(withAdvisory.label, "Ready");
    assert.equal(withAdvisory.findingNote, "1 advisory");

    const withWarning = classifyApplicationStatus({
      ...BASE,
      status: "ready",
      latest_overall_readiness: "ready",
      latest_run_is_stale: false,
      confirmed_requirement_count: 4,
      document_count: 4,
      blocking_issue_count: 0,
      warning_issue_count: 1,
    });
    assert.equal(withWarning.isStrictlyReady, true);
    assert.equal(withWarning.findingNote, "1 warning");
  });

  it("marks unclassified open issues explicitly instead of guessing", () => {
    const res = classifyApplicationStatus({
      ...BASE,
      status: "ready",
      latest_overall_readiness: "ready",
      latest_run_is_stale: false,
      confirmed_requirement_count: 4,
      document_count: 4,
      open_issue_count: 1,
    });
    assert.equal(res.isStrictlyReady, false);
    assert.equal(res.findingNote, "1 finding (unclassified)");
  });
});

describe("buildDashboardOverview", () => {
  it("computes metrics, selects priority resume target, and deduplicates attention items", () => {
    const overview = buildDashboardOverview([
      {
        ...BASE,
        id: "app-custom",
        title: "Custom guideline check",
        application_type_name: "Custom guideline check",
        status: "draft",
        confirmed_requirement_count: 0,
        document_count: 0,
        updated_at: "2026-12-30T07:00:00Z",
      },
      {
        ...BASE,
        id: "app-merit",
        title: "National Merit Scholarship 2027",
        status: "ready",
        latest_overall_readiness: "ready",
        latest_run_is_stale: false,
        latest_readiness_score: 96,
        confirmed_requirement_count: 4,
        document_count: 4,
        blocking_issue_count: 0,
        warning_issue_count: 0,
        info_issue_count: 1,
        open_issue_count: 0,
        updated_at: "2026-12-30T06:00:00Z",
      },
      {
        ...BASE,
        id: "app-exchange",
        title: "Autumn 2027 Exchange Admission",
        application_type_name: "University admission",
        status: "draft",
        confirmed_requirement_count: 1,
        document_count: 0,
        updated_at: "2026-12-29T12:00:00Z",
      },
    ]);

    assert.equal(overview.totalCount, 3);
    assert.equal(overview.readyCount, 1);
    assert.equal(overview.inProgressCount, 2);
    assert.equal(overview.resumeTarget?.app.id, "app-exchange");
    assert.equal(overview.resumeTarget?.action.tab, "checklist");
    assert.equal(overview.attentionItems.length, 1);
    assert.equal(overview.attentionItems[0]?.appId, "app-custom");
    assert.equal(overview.attentionItems[0]?.categoryLabel, "Requirements pending");
    assert.equal(overview.attentionItems[0]?.action.tab, "requirements");
    assert.equal(formatPendingActionCount(0), "No pending actions");
    assert.equal(formatPendingActionCount(1), "One pending action");
    assert.equal(formatPendingActionCount(2), "2 pending actions");
    assert.equal(overview.recentUpdates.length, 3);
    assert.equal(overview.recentUpdates[0]?.appId, "app-custom");
    assert.equal(overview.recentUpdates[1]?.findingNote, "1 advisory");
  });
});
