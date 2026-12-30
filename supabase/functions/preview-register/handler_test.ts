import {
  type CreatePreviewUserInput,
  handlePreviewRegisterRequest,
} from "./handler.ts";

function assert(condition: boolean, message: string): asserts condition {
  if (!condition) {
    throw new Error(message);
  }
}

function makeEnv(
  values: Record<string, string | undefined>,
): (name: string) => string | undefined {
  return (name: string) => values[name];
}

function makePostRequest(
  body: unknown,
  origin = "http://localhost:3000",
): Request {
  return new Request("http://localhost/functions/v1/preview-register", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: origin,
    },
    body: JSON.stringify(body),
  });
}

const VALID_BODY = {
  fullName: "Alex Rivera",
  email: "Alex@University.edu",
  password: "Password123",
  confirmPassword: "Password123",
  registrationCode: "000000",
};

Deno.test("preview-register handles OPTIONS preflight with strict allowlist CORS", async () => {
  const allowedReq = new Request(
    "http://localhost/functions/v1/preview-register",
    {
      method: "OPTIONS",
      headers: { Origin: "http://localhost:3000" },
    },
  );
  const res = await handlePreviewRegisterRequest(allowedReq);
  assert(res.status === 204, `Expected 204, got ${res.status}`);
  assert(
    res.headers.get("Access-Control-Allow-Origin") === "http://localhost:3000",
    "Expected allowlisted origin",
  );
});

Deno.test("preview-register allows public signup preflight from production origins", async () => {
  const res = await handlePreviewRegisterRequest(
    new Request("http://localhost/functions/v1/preview-register", {
      method: "OPTIONS",
      headers: { Origin: "https://evil.example" },
    }),
  );
  assert(res.status === 204, `Expected 204, got ${res.status}`);
  assert(
    res.headers.get("Access-Control-Allow-Origin") === "*",
    "Expected wildcard CORS for intentionally public registration endpoint",
  );
});

Deno.test("preview-register rejects non-POST methods with 405", async () => {
  const res = await handlePreviewRegisterRequest(
    new Request("http://localhost/functions/v1/preview-register", {
      method: "GET",
    }),
  );
  assert(res.status === 405, `Expected 405, got ${res.status}`);
  const body = await res.json();
  assert(
    body.error?.code === "METHOD_NOT_ALLOWED",
    "Expected METHOD_NOT_ALLOWED",
  );
});

Deno.test("preview-register fails closed when disabled or misconfigured", async () => {
  let called = false;
  const createUser = () => {
    called = true;
    return Promise.resolve({ user: null, error: null });
  };

  for (
    const env of [
      {},
      {
        PREVIEW_REGISTRATION_ENABLED: "false",
        PREVIEW_REGISTRATION_CODE: "000000",
      },
      { PREVIEW_REGISTRATION_ENABLED: "true" },
      {
        PREVIEW_REGISTRATION_ENABLED: "true",
        PREVIEW_REGISTRATION_CODE: "abc123",
      },
    ]
  ) {
    const res = await handlePreviewRegisterRequest(
      makePostRequest(VALID_BODY),
      {
        getEnv: makeEnv(env),
        createUser,
      },
    );
    assert(res.status === 403, `Expected 403, got ${res.status}`);
    const body = await res.json();
    assert(
      body.error?.code === "PREVIEW_REGISTRATION_DISABLED",
      "Expected PREVIEW_REGISTRATION_DISABLED",
    );
  }

  assert(
    !called,
    "createUser must never run when preview registration is disabled",
  );
});

Deno.test("preview-register validates fields and rejects invalid code without calling createUser", async () => {
  let called = false;
  const deps = {
    getEnv: makeEnv({
      PREVIEW_REGISTRATION_ENABLED: "true",
      PREVIEW_REGISTRATION_CODE: "000000",
    }),
    createUser: () => {
      called = true;
      return Promise.resolve({ user: null, error: null });
    },
  };

  const badValidation = await handlePreviewRegisterRequest(
    makePostRequest({
      fullName: "A",
      email: "bad-email",
      password: "short",
      confirmPassword: "other",
      registrationCode: "1234",
    }),
    deps,
  );
  assert(
    badValidation.status === 400,
    `Expected 400, got ${badValidation.status}`,
  );
  const badBody = await badValidation.json();
  assert(
    badBody.error?.code === "VALIDATION_ERROR",
    "Expected VALIDATION_ERROR",
  );
  assert(
    Boolean(badBody.error?.details?.fields?.fullName),
    "Expected fullName error",
  );
  assert(
    Boolean(badBody.error?.details?.fields?.email),
    "Expected email error",
  );
  assert(
    Boolean(badBody.error?.details?.fields?.password),
    "Expected password error",
  );
  assert(
    Boolean(badBody.error?.details?.fields?.confirmPassword),
    "Expected confirmPassword error",
  );
  assert(
    Boolean(badBody.error?.details?.fields?.registrationCode),
    "Expected registrationCode error",
  );

  const wrongCode = await handlePreviewRegisterRequest(
    makePostRequest({ ...VALID_BODY, registrationCode: "123456" }),
    deps,
  );
  assert(wrongCode.status === 403, `Expected 403, got ${wrongCode.status}`);
  const wrongBody = await wrongCode.json();
  assert(
    wrongBody.error?.code === "INVALID_REGISTRATION_CODE",
    "Expected INVALID_REGISTRATION_CODE",
  );
  assert(
    !called,
    "createUser must not be called for invalid input or wrong code",
  );
});

Deno.test("preview-register creates standard user with normalized email and ignores privileged payload fields", async () => {
  let captured: CreatePreviewUserInput | null = null;
  const res = await handlePreviewRegisterRequest(
    makePostRequest({
      ...VALID_BODY,
      role: "admin",
      app_metadata: { role: "judge" },
      email_confirm: false,
    }),
    {
      getEnv: makeEnv({
        PREVIEW_REGISTRATION_ENABLED: "true",
        PREVIEW_REGISTRATION_CODE: "000000",
      }),
      createUser: (input) => {
        captured = input;
        return Promise.resolve({
          user: { id: "user-123", email: input.email },
          error: null,
        });
      },
    },
  );

  assert(res.status === 201, `Expected 201, got ${res.status}`);
  assert(
    res.headers.get("Cache-Control") === "no-store",
    "Expected Cache-Control: no-store",
  );
  assert(captured !== null, "Expected createUser to be called");
  const created = captured as CreatePreviewUserInput;
  assert(created.email === "alex@university.edu", "Expected lowercased email");
  assert(created.fullName === "Alex Rivera", "Expected trimmed full name");
  assert(
    created.password === "Password123",
    "Expected password passed to Auth",
  );
  assert(!("role" in created), "Role must never be forwarded");
  assert(!("app_metadata" in created), "app_metadata must never be forwarded");

  const body = await res.json();
  assert(body.ok === true, "Expected ok: true");
  assert(body.user?.id === "user-123", "Expected user id");
  assert(body.user?.email === "alex@university.edu", "Expected user email");
  assert(body.previewShortcut === true, "Expected previewShortcut flag");
});

Deno.test("preview-register returns 409 for duplicate email and 502 safe error for Auth failure", async () => {
  const env = makeEnv({
    PREVIEW_REGISTRATION_ENABLED: "true",
    PREVIEW_REGISTRATION_CODE: "000000",
  });

  const dupRes = await handlePreviewRegisterRequest(
    makePostRequest(VALID_BODY),
    {
      getEnv: env,
      createUser: () =>
        Promise.resolve({
          user: null,
          error: {
            message:
              "A user with this email address has already been registered",
            status: 422,
            code: "email_exists",
          },
        }),
    },
  );
  assert(dupRes.status === 409, `Expected 409, got ${dupRes.status}`);
  const dupBody = await dupRes.json();
  assert(dupBody.error?.code === "ACCOUNT_EXISTS", "Expected ACCOUNT_EXISTS");

  const failRes = await handlePreviewRegisterRequest(
    makePostRequest(VALID_BODY),
    {
      getEnv: env,
      createUser: () =>
        Promise.resolve({
          user: null,
          error: {
            message: "internal-secret-stack-trace",
            status: 500,
          },
        }),
    },
  );
  assert(failRes.status === 502, `Expected 502, got ${failRes.status}`);
  const failText = await failRes.text();
  assert(
    !failText.includes("internal-secret-stack-trace"),
    "Must not leak internal Auth error details",
  );
});
