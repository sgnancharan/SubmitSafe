import type { SupabaseClient, User } from "@supabase/supabase-js";
import type { AuthenticatedContext } from "../_shared/auth.ts";
import { handleFindingsRequest } from "./handler.ts";

function assert(condition: boolean, message: string): asserts condition {
  if (!condition) {
    throw new Error(message);
  }
}

const FINDING_ID = "66666666-6666-4666-8666-666666666666";
const RUN_ID = "77777777-7777-4777-8777-777777777777";
const APP_ID = "22222222-2222-4222-8222-222222222222";
const USER_ID = "33333333-3333-4333-8333-333333333333";

const DOC_A_ID = "11111111-1111-4111-8111-111111111111";
const DOC_B_ID = "88888888-8888-4888-8888-888888888888";

function createFindingsMocks(options: {
  severity: "critical" | "error" | "warning";
  documentId?: string | null;
  findingType?: string;
  clearedByNewerRun?: boolean;
  newerRunFindings?: Array<{
    id: string;
    finding_type: string;
    document_id: string | null;
  }>;
  hasNewerRun?: boolean;
}) {
  const baseFinding = {
    id: FINDING_ID,
    verification_run_id: RUN_ID,
    document_id: options.documentId ?? null,
    requirement_template_id: null,
    finding_type: options.findingType ?? "expired_document",
    severity: options.severity,
    description: "Passport expired.",
    evidence: {},
    suggested_action: "Upload a valid passport.",
    user_review_status: "pending",
    created_at: "2026-12-29T00:00:00Z",
  };

  const hasNewerRun = options.hasNewerRun ?? Boolean(options.clearedByNewerRun);
  const newerRunFindings = options.newerRunFindings ?? [];

  const mockSupabase = {
    from: (table: string) => {
      if (table === "verification_findings") {
        const filters: Record<string, unknown> = {};
        const builder: Record<string, unknown> = {
          select: () => builder,
          eq: (col: string, val: unknown) => {
            filters[col] = val;
            return builder;
          },
          is: (col: string, val: unknown) => {
            filters[col] = val;
            return builder;
          },
          maybeSingle: () =>
            Promise.resolve({ data: baseFinding, error: null }),
          limit: () => {
            const matched = newerRunFindings.filter((f) => {
              if (
                "finding_type" in filters &&
                f.finding_type !== filters.finding_type
              ) {
                return false;
              }
              if ("document_id" in filters) {
                return f.document_id === filters.document_id;
              }
              return true;
            });
            return Promise.resolve({
              data: options.newerRunFindings !== undefined
                ? matched
                : options.clearedByNewerRun
                ? []
                : [{ id: "still-bad" }],
              error: null,
            });
          },
        };
        return builder;
      }
      if (table === "verification_runs") {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                maybeSingle: () =>
                  Promise.resolve({
                    data: {
                      id: RUN_ID,
                      application_id: APP_ID,
                      user_id: USER_ID,
                      created_at: "2026-12-29T00:00:00Z",
                    },
                    error: null,
                  }),
                eq: () => ({
                  eq: () => ({
                    gt: () => ({
                      order: () => ({
                        limit: () =>
                          Promise.resolve({
                            data: hasNewerRun ? [{ id: "newer-run-1" }] : [],
                            error: null,
                          }),
                      }),
                    }),
                  }),
                }),
              }),
            }),
          }),
        };
      }
      throw new Error(`Unexpected table ${table}`);
    },
  } as unknown as SupabaseClient;

  const mockServiceClient = {
    from: () => ({
      update: (patch: Record<string, unknown>) => ({
        eq: () => ({
          eq: () => ({
            select: () => ({
              single: () =>
                Promise.resolve({
                  data: { ...baseFinding, ...patch },
                  error: null,
                }),
            }),
          }),
        }),
      }),
    }),
  } as unknown as SupabaseClient;

  const authCtx: AuthenticatedContext = {
    user: { id: USER_ID } as User,
    userId: USER_ID,
    supabase: mockSupabase,
    accessToken: "jwt",
  };

  return { authCtx, mockServiceClient };
}

Deno.test("PATCH /findings/review allows acknowledging a finding", async () => {
  const { authCtx, mockServiceClient } = createFindingsMocks({
    severity: "critical",
  });

  const req = new Request("http://localhost/functions/v1/findings/review", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      findingId: FINDING_ID,
      userReviewStatus: "acknowledged",
    }),
  });

  const res = await handleFindingsRequest(req, {
    authenticateFn: () => Promise.resolve({ ok: true, context: authCtx }),
    serviceClientFactory: () => mockServiceClient,
  });

  assert(res.status === 200, `Expected 200, got ${res.status}`);
  const body = await res.json();
  assert(
    body.finding.user_review_status === "acknowledged",
    "Expected acknowledged status",
  );
});

Deno.test("PATCH /findings/review blocks resolving both error and critical findings without revalidation", async () => {
  for (const severity of ["error", "critical"] as const) {
    const { authCtx, mockServiceClient } = createFindingsMocks({
      severity,
      clearedByNewerRun: false,
    });

    const req = new Request("http://localhost/functions/v1/findings/review", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        findingId: FINDING_ID,
        userReviewStatus: "resolved",
        confirmManualResolution: true,
      }),
    });

    const res = await handleFindingsRequest(req, {
      authenticateFn: () => Promise.resolve({ ok: true, context: authCtx }),
      serviceClientFactory: () => mockServiceClient,
    });

    assert(
      res.status === 422,
      `Expected 422 for ${severity}, got ${res.status}`,
    );
    const body = await res.json();
    assert(
      body.error.code === "REVALIDATION_REQUIRED",
      `Expected REVALIDATION_REQUIRED for ${severity}`,
    );
  }
});

Deno.test("PATCH /findings/review allows manual confirmation only for warning/info findings", async () => {
  const { authCtx, mockServiceClient } = createFindingsMocks({
    severity: "warning",
    clearedByNewerRun: false,
  });

  const req = new Request("http://localhost/functions/v1/findings/review", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      findingId: FINDING_ID,
      userReviewStatus: "resolved",
      confirmManualResolution: true,
    }),
  });

  const res = await handleFindingsRequest(req, {
    authenticateFn: () => Promise.resolve({ ok: true, context: authCtx }),
    serviceClientFactory: () => mockServiceClient,
  });

  assert(res.status === 200, `Expected 200, got ${res.status}`);
  const body = await res.json();
  assert(
    body.finding.user_review_status === "resolved",
    "Expected resolved status for confirmed warning",
  );
});

Deno.test("PATCH /findings/review allows resolving critical finding once cleared by newer non-stale run", async () => {
  const { authCtx, mockServiceClient } = createFindingsMocks({
    severity: "critical",
    clearedByNewerRun: true,
  });

  const req = new Request("http://localhost/functions/v1/findings/review", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      findingId: FINDING_ID,
      userReviewStatus: "resolved",
    }),
  });

  const res = await handleFindingsRequest(req, {
    authenticateFn: () => Promise.resolve({ ok: true, context: authCtx }),
    serviceClientFactory: () => mockServiceClient,
  });

  assert(res.status === 200, `Expected 200, got ${res.status}`);
  const body = await res.json();
  assert(
    body.finding.user_review_status === "resolved",
    "Expected resolved status",
  );
});

Deno.test("BH-07: document-specific finding A is cleared when only document B still has the same finding_type", async () => {
  const { authCtx, mockServiceClient } = createFindingsMocks({
    severity: "critical",
    documentId: DOC_A_ID,
    findingType: "expired_document",
    hasNewerRun: true,
    newerRunFindings: [
      {
        id: "doc-b-still-expired",
        finding_type: "expired_document",
        document_id: DOC_B_ID,
      },
    ],
  });

  const res = await handleFindingsRequest(
    new Request("http://localhost/functions/v1/findings/review", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        findingId: FINDING_ID,
        userReviewStatus: "resolved",
      }),
    }),
    {
      authenticateFn: () => Promise.resolve({ ok: true, context: authCtx }),
      serviceClientFactory: () => mockServiceClient,
    },
  );

  assert(
    res.status === 200,
    `Expected doc A cleared while only doc B recurs, got ${res.status}`,
  );
  const body = await res.json();
  assert(
    body.finding.user_review_status === "resolved",
    "Expected resolved for cleared document A",
  );
});

Deno.test("BH-07: document-specific finding A stays blocked when document A still recurs in newer run", async () => {
  const { authCtx, mockServiceClient } = createFindingsMocks({
    severity: "error",
    documentId: DOC_A_ID,
    findingType: "expired_document",
    hasNewerRun: true,
    newerRunFindings: [
      {
        id: "doc-a-still-expired",
        finding_type: "expired_document",
        document_id: DOC_A_ID,
      },
    ],
  });

  const res = await handleFindingsRequest(
    new Request("http://localhost/functions/v1/findings/review", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        findingId: FINDING_ID,
        userReviewStatus: "resolved",
      }),
    }),
    {
      authenticateFn: () => Promise.resolve({ ok: true, context: authCtx }),
      serviceClientFactory: () => mockServiceClient,
    },
  );

  assert(
    res.status === 422,
    `Expected 422 REVALIDATION_REQUIRED, got ${res.status}`,
  );
  const body = await res.json();
  assert(
    body.error.code === "REVALIDATION_REQUIRED",
    "Expected REVALIDATION_REQUIRED when document A finding persists",
  );
});

Deno.test("BH-07: application-level finding (document_id null) is NOT cleared if null finding persists and IS cleared if only doc findings exist", async () => {
  // Still recurs with document_id = null -> blocked (422)
  {
    const { authCtx, mockServiceClient } = createFindingsMocks({
      severity: "critical",
      documentId: null,
      findingType: "missing_document",
      hasNewerRun: true,
      newerRunFindings: [
        {
          id: "still-missing",
          finding_type: "missing_document",
          document_id: null,
        },
      ],
    });
    const res = await handleFindingsRequest(
      new Request("http://localhost/functions/v1/findings/review", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          findingId: FINDING_ID,
          userReviewStatus: "resolved",
        }),
      }),
      {
        authenticateFn: () => Promise.resolve({ ok: true, context: authCtx }),
        serviceClientFactory: () => mockServiceClient,
      },
    );
    assert(
      res.status === 422,
      `Expected 422 when app-level finding recurs, got ${res.status}`,
    );
  }

  // Only a doc-scoped finding with the same type exists -> app-level null finding IS cleared (200)
  {
    const { authCtx, mockServiceClient } = createFindingsMocks({
      severity: "critical",
      documentId: null,
      findingType: "missing_document",
      hasNewerRun: true,
      newerRunFindings: [
        {
          id: "doc-scoped-only",
          finding_type: "missing_document",
          document_id: DOC_A_ID,
        },
      ],
    });
    const res = await handleFindingsRequest(
      new Request("http://localhost/functions/v1/findings/review", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          findingId: FINDING_ID,
          userReviewStatus: "resolved",
        }),
      }),
      {
        authenticateFn: () => Promise.resolve({ ok: true, context: authCtx }),
        serviceClientFactory: () => mockServiceClient,
      },
    );
    assert(
      res.status === 200,
      `Expected 200 when only doc-scoped finding exists, got ${res.status}`,
    );
  }
});
