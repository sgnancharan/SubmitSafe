import type { SupabaseClient, User } from "@supabase/supabase-js";
import type { AuthenticatedContext } from "../_shared/auth.ts";
import { handleTemplatesRequest } from "./handler.ts";

function assert(condition: boolean, message: string): asserts condition {
  if (!condition) {
    throw new Error(message);
  }
}

const APP_ID = "22222222-2222-4222-8222-222222222222";
const OTHER_APP_ID = "99999999-9999-4999-8999-999999999999";
const REQ_ID = "55555555-5555-4555-8555-555555555555";
const OTHER_REQ_ID = "66666666-6666-4666-8666-666666666666";
const USER_ID = "33333333-3333-4333-8333-333333333333";

function createMockClients(options?: {
  ownedAppIds?: string[];
  ownedReqIds?: string[];
  existingReqOverrides?: Partial<{
    status: "proposed" | "confirmed" | "rejected";
    title: string;
    description: string;
    required_document_type: string;
    official_source_url: string | null;
    provenance_status:
      | "ai_proposed"
      | "user_confirmed"
      | "verified_official"
      | "rejected";
    validation_rules: Record<string, unknown>;
    confirmed_at: string | null;
  }>;
  priorActiveRunIds?: string[];
}) {
  const ownedApps = new Set(options?.ownedAppIds ?? [APP_ID]);
  const ownedReqs = new Set(options?.ownedReqIds ?? [REQ_ID]);

  const existingStatus = options?.existingReqOverrides?.status ?? "proposed";
  const existingReq = {
    id: REQ_ID,
    application_id: APP_ID,
    user_id: USER_ID,
    source_document_id: null,
    code: "valid_passport",
    title: options?.existingReqOverrides?.title ?? "Passport",
    description: options?.existingReqOverrides?.description ??
      "Original description",
    required_document_type:
      options?.existingReqOverrides?.required_document_type ?? "passport",
    is_mandatory: true,
    accepted_formats: [
      "application/pdf",
      "image/jpeg",
      "image/png",
      "image/webp",
    ],
    validity_guidance: null,
    official_source_url: options?.existingReqOverrides?.official_source_url ??
      null,
    obtain_instructions: "",
    provenance_status: options?.existingReqOverrides?.provenance_status ??
      (existingStatus === "confirmed"
        ? "user_confirmed"
        : existingStatus === "rejected"
        ? "rejected"
        : "ai_proposed"),
    validation_rules: options?.existingReqOverrides?.validation_rules ?? {
      mustBeUnexpired: true,
      requireNameMatch: true,
    },
    source_reference: "Submit passport.",
    status: existingStatus,
    confirmed_at: options?.existingReqOverrides?.confirmed_at ?? null,
    created_at: "2026-12-28T00:00:00Z",
    updated_at: "2026-12-28T00:00:00Z",
  };

  let serviceRequirementUpdates = 0;
  let staleRunUpdates = 0;
  let deletedRun = false;
  const appUpdates: Array<Record<string, unknown>> = [];
  const priorActiveRunIds = options?.priorActiveRunIds ?? ["run-prev-1"];

  const mockUserSupabase = {
    from: (table: string) => {
      if (table === "applications") {
        return {
          select: () => ({
            eq: (_col: string, appId: string) => ({
              eq: () => ({
                maybeSingle: () =>
                  Promise.resolve({
                    data: ownedApps.has(appId)
                      ? { id: appId, application_type_id: "type-1" }
                      : null,
                    error: null,
                  }),
              }),
            }),
          }),
        };
      }

      if (table === "application_types" || table === "requirement_templates") {
        return {
          select: () => ({
            order: () => Promise.resolve({ data: [], error: null }),
          }),
        };
      }

      if (table === "application_requirements") {
        return {
          select: () => ({
            eq: (_c1: string, idOrApp: string) => ({
              eq: () => ({
                order: () =>
                  Promise.resolve({
                    data: ownedApps.has(idOrApp) ? [existingReq] : [],
                    error: null,
                  }),
                eq: () => ({
                  maybeSingle: () =>
                    Promise.resolve({
                      data: ownedReqs.has(idOrApp) ? existingReq : null,
                      error: null,
                    }),
                }),
              }),
            }),
          }),
          update: () => {
            throw new Error(
              "Direct authenticated RLS update must not be used on application_requirements",
            );
          },
          insert: () => {
            throw new Error(
              "Direct authenticated RLS insert must not be used on application_requirements",
            );
          },
          delete: () => {
            throw new Error(
              "Direct authenticated RLS delete must not be used on application_requirements",
            );
          },
        };
      }

      throw new Error(`Unexpected table ${table}`);
    },
  } as unknown as SupabaseClient;

  const mockServiceSupabase = {
    from: (table: string) => {
      if (table === "application_requirements") {
        return {
          update: (patch: Record<string, unknown>) => {
            serviceRequirementUpdates++;
            return {
              eq: () => ({
                eq: () => ({
                  eq: () => ({
                    select: () => ({
                      single: () =>
                        Promise.resolve({
                          data: { ...existingReq, ...patch },
                          error: null,
                        }),
                    }),
                  }),
                }),
              }),
            };
          },
        };
      }

      if (table === "verification_runs") {
        return {
          update: (patch: Record<string, unknown>) => {
            if (patch.is_stale === true) {
              staleRunUpdates++;
            }
            return {
              eq: () => ({
                eq: () => ({
                  eq: () => ({
                    select: () =>
                      Promise.resolve({
                        data: priorActiveRunIds.map((id) => ({ id })),
                        error: null,
                      }),
                  }),
                }),
              }),
            };
          },
          delete: () => {
            deletedRun = true;
            return {};
          },
        };
      }

      if (table === "applications") {
        return {
          update: (patch: Record<string, unknown>) => {
            appUpdates.push(patch);
            return {
              eq: () => ({
                eq: () => Promise.resolve({ error: null }),
              }),
            };
          },
        };
      }

      throw new Error(`Unexpected service_role table ${table}`);
    },
  } as unknown as SupabaseClient;

  const authCtx: AuthenticatedContext = {
    user: { id: USER_ID } as User,
    userId: USER_ID,
    supabase: mockUserSupabase,
    accessToken: "jwt",
  };

  return {
    authCtx,
    serviceClientFactory: () => mockServiceSupabase,
    getServiceUpdates: () => serviceRequirementUpdates,
    getStaleRunUpdates: () => staleRunUpdates,
    wasRunDeleted: () => deletedRun,
    appUpdates,
  };
}

Deno.test("GET /templates requires authentication", async () => {
  const req = new Request("http://localhost/functions/v1/templates");
  const res = await handleTemplatesRequest(req);
  assert(res.status === 401, `Expected 401, got ${res.status}`);
});

Deno.test("GET /templates?applicationId=... reads user application requirements via RLS SELECT", async () => {
  const mocks = createMockClients();
  const req = new Request(
    `http://localhost/functions/v1/templates?applicationId=${APP_ID}`,
  );
  const res = await handleTemplatesRequest(req, {
    authenticateFn: () => Promise.resolve({ ok: true, context: mocks.authCtx }),
  });

  assert(res.status === 200, `Expected 200, got ${res.status}`);
  const body = await res.json();
  assert(
    Array.isArray(body.applicationRequirements) &&
      body.applicationRequirements.length === 1,
    "Expected proposed application requirements",
  );
  assert(
    mocks.getServiceUpdates() === 0,
    "GET /templates should remain read-only via RLS",
  );
});

Deno.test("POST /templates/confirm confirms proposed requirement via service_role and invalidates prior runs (H3)", async () => {
  const mocks = createMockClients({
    existingReqOverrides: { status: "proposed", confirmed_at: null },
    priorActiveRunIds: ["run-prev-1"],
  });
  const req = new Request("http://localhost/functions/v1/templates/confirm", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      applicationId: APP_ID,
      requirements: [
        {
          id: REQ_ID,
          title: "Valid Passport (Bio Page)",
          requiredDocumentType: "passport",
          validationRules: { mustBeUnexpired: true, requireNameMatch: true },
          status: "confirmed",
        },
      ],
    }),
  });

  const res = await handleTemplatesRequest(req, {
    authenticateFn: () => Promise.resolve({ ok: true, context: mocks.authCtx }),
    serviceClientFactory: mocks.serviceClientFactory,
  });

  assert(res.status === 200, `Expected 200, got ${res.status}`);
  const body = await res.json();
  assert(body.confirmedCount === 1, "Expected confirmedCount=1");
  assert(body.invalidatedRunCount === 1, "Expected invalidatedRunCount=1");
  assert(
    mocks.getServiceUpdates() === 1,
    "Expected mutation to execute via service_role",
  );
  assert(
    mocks.getStaleRunUpdates() === 1 && !mocks.wasRunDeleted(),
    "Expected prior runs marked stale without deleting history",
  );
  assert(
    body.requirements[0].status === "confirmed" &&
      typeof body.requirements[0].confirmed_at === "string",
    "Expected confirmed status and confirmed_at timestamp",
  );
});

Deno.test("POST /templates/confirm rejecting a previously confirmed requirement invalidates prior runs (H3)", async () => {
  const mocks = createMockClients({
    existingReqOverrides: {
      status: "confirmed",
      confirmed_at: "2026-12-28T10:00:00Z",
    },
    priorActiveRunIds: ["run-prev-1", "run-prev-2"],
  });
  const req = new Request("http://localhost/functions/v1/templates/confirm", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      applicationId: APP_ID,
      requirements: [{ id: REQ_ID, status: "rejected" }],
    }),
  });

  const res = await handleTemplatesRequest(req, {
    authenticateFn: () => Promise.resolve({ ok: true, context: mocks.authCtx }),
    serviceClientFactory: mocks.serviceClientFactory,
  });

  assert(res.status === 200, `Expected 200, got ${res.status}`);
  const body = await res.json();
  assert(body.rejectedCount === 1, "Expected rejectedCount=1");
  assert(body.invalidatedRunCount === 2, "Expected 2 prior runs invalidated");
  assert(
    mocks.getStaleRunUpdates() === 1 && !mocks.wasRunDeleted(),
    "Expected prior runs marked stale without deleting history",
  );
  assert(
    body.requirements[0].status === "rejected" &&
      body.requirements[0].confirmed_at === null,
    "Expected rejected status and null confirmed_at",
  );
});

Deno.test("POST /templates/confirm changing rules on an already confirmed requirement invalidates prior runs (H3)", async () => {
  const mocks = createMockClients({
    existingReqOverrides: {
      status: "confirmed",
      confirmed_at: "2026-12-28T10:00:00Z",
      validation_rules: { mustBeUnexpired: false, requireNameMatch: true },
    },
    priorActiveRunIds: ["run-prev-1"],
  });
  const req = new Request("http://localhost/functions/v1/templates/confirm", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      applicationId: APP_ID,
      requirements: [
        {
          id: REQ_ID,
          validationRules: {
            mustBeUnexpired: true,
            requireNameMatch: true,
            maxAgeDays: 90,
          },
          status: "confirmed",
        },
      ],
    }),
  });

  const res = await handleTemplatesRequest(req, {
    authenticateFn: () => Promise.resolve({ ok: true, context: mocks.authCtx }),
    serviceClientFactory: mocks.serviceClientFactory,
  });

  assert(res.status === 200, `Expected 200, got ${res.status}`);
  const body = await res.json();
  assert(body.invalidatedRunCount === 1, "Rule change must invalidate runs");
  assert(mocks.getStaleRunUpdates() === 1, "Expected prior runs marked stale");
});

Deno.test("POST /templates/confirm no-op update on unchanged confirmed requirement does NOT invalidate runs (H3)", async () => {
  const mocks = createMockClients({
    existingReqOverrides: {
      status: "confirmed",
      title: "Passport",
      required_document_type: "passport",
      validation_rules: { mustBeUnexpired: true, requireNameMatch: true },
      confirmed_at: "2026-12-28T10:00:00Z",
    },
  });
  const req = new Request("http://localhost/functions/v1/templates/confirm", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      applicationId: APP_ID,
      requirements: [
        {
          id: REQ_ID,
          title: "Passport",
          requiredDocumentType: "passport",
          // Reversed key order should still be recognized as unchanged
          validationRules: { requireNameMatch: true, mustBeUnexpired: true },
          status: "confirmed",
        },
      ],
    }),
  });

  const res = await handleTemplatesRequest(req, {
    authenticateFn: () => Promise.resolve({ ok: true, context: mocks.authCtx }),
    serviceClientFactory: mocks.serviceClientFactory,
  });

  assert(res.status === 200, `Expected 200, got ${res.status}`);
  const body = await res.json();
  assert(
    body.invalidatedRunCount === 0,
    `No-op update must not invalidate runs; got ${body.invalidatedRunCount}`,
  );
  assert(
    mocks.getServiceUpdates() === 0 && mocks.getStaleRunUpdates() === 0,
    "No-op update must not write requirements or mark runs stale",
  );
  assert(
    body.requirements[0].confirmed_at === "2026-12-28T10:00:00Z",
    "Original confirmed_at must be preserved on no-op",
  );
});

Deno.test("POST /templates/confirm rejecting a proposed draft does not invalidate prior valid runs (H3)", async () => {
  const mocks = createMockClients({
    existingReqOverrides: { status: "proposed", confirmed_at: null },
  });
  const req = new Request("http://localhost/functions/v1/templates/confirm", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      applicationId: APP_ID,
      requirements: [{ id: REQ_ID, status: "rejected" }],
    }),
  });

  const res = await handleTemplatesRequest(req, {
    authenticateFn: () => Promise.resolve({ ok: true, context: mocks.authCtx }),
    serviceClientFactory: mocks.serviceClientFactory,
  });

  assert(res.status === 200, `Expected 200, got ${res.status}`);
  const body = await res.json();
  assert(body.rejectedCount === 1, "Expected rejectedCount=1");
  assert(
    body.invalidatedRunCount === 0,
    "Rejecting proposed draft must not invalidate runs",
  );
  assert(
    mocks.getServiceUpdates() === 1 && mocks.getStaleRunUpdates() === 0,
    "Expected requirement update without run invalidation",
  );
});

Deno.test("POST /templates/confirm rejects missing or invalid status with HTTP 400 (M1)", async () => {
  for (const badStatus of [undefined, null, "", "proposed", "approved", 123]) {
    const mocks = createMockClients();
    const req = new Request(
      "http://localhost/functions/v1/templates/confirm",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          applicationId: APP_ID,
          requirements: [
            badStatus === undefined
              ? { id: REQ_ID }
              : { id: REQ_ID, status: badStatus },
          ],
        }),
      },
    );

    const res = await handleTemplatesRequest(req, {
      authenticateFn: () =>
        Promise.resolve({ ok: true, context: mocks.authCtx }),
      serviceClientFactory: mocks.serviceClientFactory,
    });

    assert(
      res.status === 400,
      `Expected 400 for status=${String(badStatus)}, got ${res.status}`,
    );
    const body = await res.json();
    assert(
      body.error.code === "INVALID_REQUIREMENT_STATUS",
      "Expected INVALID_REQUIREMENT_STATUS",
    );
    assert(
      mocks.getServiceUpdates() === 0 && mocks.getStaleRunUpdates() === 0,
      "Invalid status must never trigger service_role writes",
    );
  }
});

Deno.test("POST /templates/confirm rejects cross-user applications without service_role writes", async () => {
  const mocks = createMockClients({ ownedAppIds: [] });
  const req = new Request("http://localhost/functions/v1/templates/confirm", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      applicationId: OTHER_APP_ID,
      requirements: [{ id: REQ_ID, status: "confirmed" }],
    }),
  });

  const res = await handleTemplatesRequest(req, {
    authenticateFn: () => Promise.resolve({ ok: true, context: mocks.authCtx }),
    serviceClientFactory: mocks.serviceClientFactory,
  });

  assert(res.status === 404, `Expected 404, got ${res.status}`);
  assert(
    mocks.getServiceUpdates() === 0 && mocks.getStaleRunUpdates() === 0,
    "service_role must not update unowned applications",
  );
});

Deno.test("POST /templates/confirm rejects batches with an unowned or cross-app requirement before any write", async () => {
  const mocks = createMockClients({ ownedReqIds: [REQ_ID] });
  const req = new Request("http://localhost/functions/v1/templates/confirm", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      applicationId: APP_ID,
      requirements: [
        { id: REQ_ID, status: "confirmed" },
        { id: OTHER_REQ_ID, status: "confirmed" },
      ],
    }),
  });

  const res = await handleTemplatesRequest(req, {
    authenticateFn: () => Promise.resolve({ ok: true, context: mocks.authCtx }),
    serviceClientFactory: mocks.serviceClientFactory,
  });

  assert(res.status === 404, `Expected 404, got ${res.status}`);
  assert(
    mocks.getServiceUpdates() === 0 && mocks.getStaleRunUpdates() === 0,
    "No service_role updates may execute if any item in the batch fails ownership checks",
  );
});

Deno.test("POST /templates/confirm rejects empty or unsupported acceptedFormats with 400 INVALID_ACCEPTED_FORMATS", async () => {
  for (
    const badFormats of [
      [],
      ["image/gif"],
      ["application/pdf", null],
      "application/pdf",
    ]
  ) {
    const mocks = createMockClients();
    const req = new Request(
      "http://localhost/functions/v1/templates/confirm",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          applicationId: APP_ID,
          requirements: [
            {
              id: REQ_ID,
              status: "confirmed",
              acceptedFormats: badFormats,
            },
          ],
        }),
      },
    );

    const res = await handleTemplatesRequest(req, {
      authenticateFn: () =>
        Promise.resolve({ ok: true, context: mocks.authCtx }),
      serviceClientFactory: mocks.serviceClientFactory,
    });

    assert(res.status === 400, `Expected 400, got ${res.status}`);
    const body = await res.json();
    assert(
      body.error.code === "INVALID_ACCEPTED_FORMATS",
      `Expected INVALID_ACCEPTED_FORMATS, got ${body.error.code}`,
    );
    assert(
      mocks.getServiceUpdates() === 0 && mocks.getStaleRunUpdates() === 0,
      "Invalid acceptedFormats must never trigger service_role writes",
    );
  }
});

Deno.test("POST /templates/confirm invalidates verification runs when isMandatory or acceptedFormats change on a confirmed requirement", async () => {
  const mocks = createMockClients({
    existingReqOverrides: {
      status: "confirmed",
      confirmed_at: "2026-12-28T00:00:00Z",
    },
  });

  const req = new Request("http://localhost/functions/v1/templates/confirm", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      applicationId: APP_ID,
      requirements: [
        {
          id: REQ_ID,
          status: "confirmed",
          isMandatory: false,
          acceptedFormats: ["application/pdf"],
          validityGuidance: "Must be issued within 6 months.",
          obtainInstructions: "Download official copy from portal.",
        },
      ],
    }),
  });

  const res = await handleTemplatesRequest(req, {
    authenticateFn: () => Promise.resolve({ ok: true, context: mocks.authCtx }),
    serviceClientFactory: mocks.serviceClientFactory,
  });

  assert(res.status === 200, `Expected 200, got ${res.status}`);
  const body = await res.json();
  assert(
    body.invalidatedRunCount === 1,
    `Expected invalidatedRunCount=1, got ${body.invalidatedRunCount}`,
  );
  assert(
    mocks.getServiceUpdates() === 1 && mocks.getStaleRunUpdates() === 1,
    "Changing isMandatory/acceptedFormats on a confirmed requirement must invalidate prior runs",
  );
});

Deno.test("POST /templates/confirm ignores client provenanceStatus/officialSourceUrl and downgrades user-edited verified_official rows to user_confirmed", async () => {
  // 1. Client attempts to inject provenanceStatus="verified_official" on a proposed row
  {
    const mocks = createMockClients({
      existingReqOverrides: {
        status: "proposed",
        official_source_url: "https://uni.example.edu/admissions",
      },
    });
    const res = await handleTemplatesRequest(
      new Request("http://localhost/functions/v1/templates/confirm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          applicationId: APP_ID,
          requirements: [
            {
              id: REQ_ID,
              status: "confirmed",
              provenanceStatus: "verified_official",
              officialSourceUrl: "https://spoofed.example/official",
            },
          ],
        }),
      }),
      {
        authenticateFn: () =>
          Promise.resolve({ ok: true, context: mocks.authCtx }),
        serviceClientFactory: mocks.serviceClientFactory,
      },
    );
    assert(res.status === 200, `Expected 200, got ${res.status}`);
    const body = await res.json();
    assert(
      body.requirements[0].provenance_status === "user_confirmed",
      `Expected user_confirmed despite spoofed provenanceStatus, got ${
        body.requirements[0].provenance_status
      }`,
    );
    assert(
      body.requirements[0].official_source_url ===
        "https://uni.example.edu/admissions",
      "Client-supplied officialSourceUrl must be ignored",
    );
  }

  // 2. Editing title/description on a pre-existing verified_official row downgrades provenance to user_confirmed
  {
    const mocks = createMockClients({
      existingReqOverrides: {
        status: "confirmed",
        provenance_status: "verified_official",
        official_source_url: "https://uni.example.edu/admissions",
        confirmed_at: "2026-12-28T00:00:00Z",
      },
    });
    const res = await handleTemplatesRequest(
      new Request("http://localhost/functions/v1/templates/confirm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          applicationId: APP_ID,
          requirements: [
            {
              id: REQ_ID,
              status: "confirmed",
              title: "User Altered Title",
            },
          ],
        }),
      }),
      {
        authenticateFn: () =>
          Promise.resolve({ ok: true, context: mocks.authCtx }),
        serviceClientFactory: mocks.serviceClientFactory,
      },
    );
    assert(res.status === 200, `Expected 200, got ${res.status}`);
    const body = await res.json();
    assert(
      body.requirements[0].provenance_status === "user_confirmed",
      "User edits to any field on a verified_official requirement must downgrade provenance to user_confirmed",
    );
  }
});
