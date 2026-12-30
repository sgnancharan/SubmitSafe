import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildGreetingName,
  filterAndSortApplications,
  formatShortDate,
  getApplicationStatusMeta,
  validateApplicationDraft,
} from "./dashboard-helpers";
import type { ApplicationSummary } from "./server-queries";

const SAMPLE_APPS: ApplicationSummary[] = [
  {
    id: "app-1",
    application_type_id: "t-1",
    application_type_name: "Scholarship & Fellowship Application",
    title: "Merit Scholarship 2026",
    status: "collecting_documents",
    created_at: "2026-12-20T10:00:00Z",
    updated_at: "2026-12-29T12:00:00Z",
  },
  {
    id: "app-2",
    application_type_id: "t-2",
    application_type_name: "University & Graduate Admission",
    title: "Fall 2027 MS Computer Science",
    status: "needs_attention",
    created_at: "2026-12-18T10:00:00Z",
    updated_at: "2026-12-28T09:00:00Z",
  },
  {
    id: "app-3",
    application_type_id: "t-3",
    application_type_name: "Custom Guideline Readiness Check",
    title: "Exchange Program Dossier",
    status: "ready",
    created_at: "2026-12-15T10:00:00Z",
    updated_at: "2026-12-30T08:00:00Z",
  },
];

describe("filterAndSortApplications", () => {
  it("filters by search query across title and application type name", () => {
    const res = filterAndSortApplications(SAMPLE_APPS, {
      query: "scholarship",
      statusFilter: "all",
      sortBy: "updated_desc",
    });
    assert.deepEqual(
      res.map((a) => a.id),
      ["app-1"],
    );
  });

  it("filters by status and maps not_ready into needs_attention", () => {
    const res = filterAndSortApplications(
      [...SAMPLE_APPS, { ...SAMPLE_APPS[0], id: "app-4", status: "not_ready" }],
      {
        query: "",
        statusFilter: "needs_attention",
        sortBy: "updated_desc",
      },
    );
    assert.deepEqual(
      res.map((a) => a.id).sort(),
      ["app-2", "app-4"],
    );
  });

  it("sorts by updated_desc, updated_asc, title_asc, and status priority", () => {
    assert.deepEqual(
      filterAndSortApplications(SAMPLE_APPS, {
        query: "",
        statusFilter: "all",
        sortBy: "updated_desc",
      }).map((a) => a.id),
      ["app-3", "app-1", "app-2"],
    );
    assert.deepEqual(
      filterAndSortApplications(SAMPLE_APPS, {
        query: "",
        statusFilter: "all",
        sortBy: "updated_asc",
      }).map((a) => a.id),
      ["app-2", "app-1", "app-3"],
    );
    assert.deepEqual(
      filterAndSortApplications(SAMPLE_APPS, {
        query: "",
        statusFilter: "all",
        sortBy: "title_asc",
      }).map((a) => a.id),
      ["app-3", "app-2", "app-1"],
    );
    assert.deepEqual(
      filterAndSortApplications(SAMPLE_APPS, {
        query: "",
        statusFilter: "all",
        sortBy: "status",
      }).map((a) => a.id),
      ["app-2", "app-1", "app-3"],
    );
  });
});

describe("validateApplicationDraft", () => {
  it("accepts valid title and type id and trims whitespace", () => {
    const res = validateApplicationDraft({
      title: "  Spring Fellowship 2027  ",
      applicationTypeId: "uuid-1",
    });
    assert.deepEqual(res, { valid: true, trimmedTitle: "Spring Fellowship 2027" });
  });

  it("rejects short title or missing type id", () => {
    assert.equal(
      validateApplicationDraft({ title: "A", applicationTypeId: "uuid-1" })
        .valid,
      false,
    );
    assert.equal(
      validateApplicationDraft({ title: "Valid Name", applicationTypeId: "" })
        .valid,
      false,
    );
  });
});

describe("dashboard presentation helpers", () => {
  it("returns safe semantic status meta, short date, and greeting first name", () => {
    assert.equal(getApplicationStatusMeta("ready").tone, "ok");
    assert.equal(getApplicationStatusMeta("needs_attention").tone, "err");
    assert.equal(formatShortDate("invalid"), "Date unavailable");
    assert.equal(buildGreetingName("Aarav Deshmukh"), "Aarav");
    assert.equal(buildGreetingName("student@example.edu"), "");
  });
});
