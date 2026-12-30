import type { StatusTone } from "@/components/design-system/status-pill";
import type { ApplicationSummary } from "./server-queries";

export type DashboardStatusFilter =
  | "all"
  | "draft"
  | "collecting_documents"
  | "verifying"
  | "ready"
  | "needs_attention";

export type DashboardSortKey =
  | "updated_desc"
  | "updated_asc"
  | "title_asc"
  | "status";

export interface ApplicationStatusMeta {
  label: string;
  tone: StatusTone;
  sortRank: number;
}

const STATUS_META_MAP: Record<string, ApplicationStatusMeta> = {
  needs_attention: { label: "Needs attention", tone: "err", sortRank: 0 },
  not_ready: { label: "Needs attention", tone: "err", sortRank: 0 },
  verifying: { label: "Verifying", tone: "info", sortRank: 1 },
  collecting_documents: {
    label: "Collecting documents",
    tone: "info",
    sortRank: 2,
  },
  draft: { label: "Draft", tone: "neutral", sortRank: 3 },
  incomplete: { label: "Incomplete", tone: "warn", sortRank: 3 },
  ready: { label: "Ready", tone: "ok", sortRank: 4 },
  archived: { label: "Archived", tone: "neutral", sortRank: 5 },
};

export function getApplicationStatusMeta(status: string): ApplicationStatusMeta {
  return (
    STATUS_META_MAP[status] ?? {
      label: status.replace(/_/g, " "),
      tone: "neutral",
      sortRank: 6,
    }
  );
}

export const DASHBOARD_STATUS_FILTERS: readonly {
  key: DashboardStatusFilter;
  label: string;
}[] = [
  { key: "all", label: "All" },
  { key: "draft", label: "Draft" },
  { key: "collecting_documents", label: "Collecting" },
  { key: "needs_attention", label: "Needs attention" },
  { key: "ready", label: "Ready" },
];

export const DASHBOARD_SORT_OPTIONS: readonly {
  key: DashboardSortKey;
  label: string;
}[] = [
  { key: "updated_desc", label: "Recently updated" },
  { key: "updated_asc", label: "Oldest updated" },
  { key: "title_asc", label: "Title (A–Z)" },
  { key: "status", label: "Status priority" },
];

export function filterAndSortApplications(
  applications: readonly ApplicationSummary[],
  params: {
    query: string;
    statusFilter: DashboardStatusFilter;
    sortBy: DashboardSortKey;
  },
): ApplicationSummary[] {
  const q = params.query.trim().toLowerCase();
  const filtered = applications.filter((app) => {
    const matchesQuery =
      !q ||
      app.title.toLowerCase().includes(q) ||
      (app.application_type_name?.toLowerCase().includes(q) ?? false);
    if (!matchesQuery) {
      return false;
    }
    if (params.statusFilter === "all") {
      return true;
    }
    if (params.statusFilter === "needs_attention") {
      return app.status === "needs_attention" || app.status === "not_ready";
    }
    return app.status === params.statusFilter;
  });

  const sorted = [...filtered];
  sorted.sort((a, b) => {
    if (params.sortBy === "title_asc") {
      return a.title.localeCompare(b.title);
    }
    if (params.sortBy === "status") {
      const rankDiff =
        getApplicationStatusMeta(a.status).sortRank -
        getApplicationStatusMeta(b.status).sortRank;
      if (rankDiff !== 0) {
        return rankDiff;
      }
      return (
        new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime()
      );
    }
    const diff =
      new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime();
    return params.sortBy === "updated_asc" ? -diff : diff;
  });
  return sorted;
}

export function validateApplicationDraft(input: {
  title: string;
  applicationTypeId: string;
}): { valid: true; trimmedTitle: string } | { valid: false; error: string } {
  const trimmedTitle = input.title.trim();
  if (trimmedTitle.length < 2 || trimmedTitle.length > 200) {
    return {
      valid: false,
      error: "Enter an application name between 2 and 200 characters.",
    };
  }
  if (!input.applicationTypeId.trim()) {
    return {
      valid: false,
      error: "Select an application type from the catalog before continuing.",
    };
  }
  return { valid: true, trimmedTitle };
}

export function formatShortDate(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) {
    return "Date unavailable";
  }
  return parsed.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

export function buildGreetingName(displayName: string): string {
  const trimmed = displayName.trim();
  if (!trimmed || trimmed.includes("@")) {
    return "";
  }
  return trimmed.split(/\s+/)[0] ?? "";
}
