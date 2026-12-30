import { handleCorsPreflight } from "../_shared/cors.ts";
import { getOptionalEnv } from "../_shared/env.ts";
import { errorResponse, jsonResponse } from "../_shared/response.ts";
import { createServiceRoleClient } from "../_shared/service_client.ts";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const REGISTRATION_CODE_PATTERN = /^\d{6}$/;
const MIN_PASSWORD_LENGTH = 8;
const MAX_PASSWORD_LENGTH = 128;
const MAX_BODY_BYTES = 8_192;
const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

function publicErrorResponse(
  req: Request,
  code: string,
  message: string,
  status = 400,
  details?: unknown,
): Response {
  return errorResponse(req, code, message, status, details, { publicEndpoint: true });
}

function publicJsonResponse<T>(
  req: Request,
  data: T,
  status = 200,
  extraHeaders?: HeadersInit,
): Response {
  return jsonResponse(req, data, status, extraHeaders, { publicEndpoint: true });
}

export interface CreatePreviewUserInput {
  email: string;
  password: string;
  fullName: string;
}

export interface CreatePreviewUserResult {
  user: { id: string; email: string } | null;
  error: {
    message: string;
    status?: number;
    code?: string;
  } | null;
}

export interface PreviewRegisterDeps {
  getEnv: (name: string) => string | undefined;
  createUser: (
    input: CreatePreviewUserInput,
  ) => Promise<CreatePreviewUserResult>;
}

const DEFAULT_DEPS: PreviewRegisterDeps = {
  getEnv: getOptionalEnv,
  async createUser(input) {
    const supabase = createServiceRoleClient();
    const { data, error } = await supabase.auth.admin.createUser({
      email: input.email,
      password: input.password,
      email_confirm: true,
      // Explicitly pass only `full_name` in user_metadata; never forward
      // roles, app_metadata, or arbitrary client-supplied metadata.
      user_metadata: {
        full_name: input.fullName,
      },
    });

    if (error) {
      return {
        user: null,
        error: {
          message: error.message,
          status: error.status,
          code: error.code,
        },
      };
    }

    if (!data.user?.id || !data.user.email) {
      return {
        user: null,
        error: { message: "Auth user creation returned an incomplete record." },
      };
    }

    return {
      user: {
        id: data.user.id,
        email: data.user.email,
      },
      error: null,
    };
  },
};

function timingSafeEqualStrings(a: string, b: string): boolean {
  const encoder = new TextEncoder();
  const aBytes = encoder.encode(a);
  const bBytes = encoder.encode(b);

  if (aBytes.length !== bBytes.length) {
    return false;
  }

  let diff = 0;
  for (let i = 0; i < aBytes.length; i += 1) {
    diff |= aBytes[i] ^ bBytes[i];
  }
  return diff === 0;
}

function isDuplicateAccountError(error: {
  message: string;
  status?: number;
  code?: string;
}): boolean {
  const code = error.code?.toLowerCase() ?? "";
  if (code === "email_exists" || code === "user_already_exists") {
    return true;
  }
  if (
    /already.*registered|already.*exists|email.*exists|duplicate/i.test(
      error.message,
    )
  ) {
    return true;
  }
  return error.status === 422 &&
    /already|exists|registered/i.test(error.message);
}

function isAuthValidationError(error: {
  message: string;
  status?: number;
  code?: string;
}): boolean {
  const code = error.code?.toLowerCase() ?? "";
  if (
    code === "weak_password" ||
    code === "validation_failed" ||
    code === "email_address_invalid"
  ) {
    return true;
  }
  return /weak password|invalid email|password.*should/i.test(error.message);
}

async function readBoundedJson(
  req: Request,
): Promise<
  | { ok: true; value: Record<string, unknown> }
  | { ok: false; status: number; code: string; message: string }
> {
  const contentLengthHeader = req.headers.get("Content-Length");
  if (contentLengthHeader) {
    const parsedLength = Number.parseInt(contentLengthHeader, 10);
    if (Number.isFinite(parsedLength) && parsedLength > MAX_BODY_BYTES) {
      return {
        ok: false,
        status: 413,
        code: "PAYLOAD_TOO_LARGE",
        message: "Request body is too large.",
      };
    }
  }

  let rawText: string;
  try {
    rawText = await req.text();
  } catch {
    return {
      ok: false,
      status: 400,
      code: "INVALID_JSON",
      message: "Unable to read request body.",
    };
  }

  if (new TextEncoder().encode(rawText).byteLength > MAX_BODY_BYTES) {
    return {
      ok: false,
      status: 413,
      code: "PAYLOAD_TOO_LARGE",
      message: "Request body is too large.",
    };
  }

  try {
    const parsed: unknown = JSON.parse(rawText);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {
        ok: false,
        status: 400,
        code: "INVALID_JSON",
        message: "Request body must be a JSON object.",
      };
    }
    return { ok: true, value: parsed as Record<string, unknown> };
  } catch {
    return {
      ok: false,
      status: 400,
      code: "INVALID_JSON",
      message: "Request body must be valid JSON.",
    };
  }
}

function validateRequestPayload(body: Record<string, unknown>):
  | {
    ok: true;
    data: {
      fullName: string;
      email: string;
      password: string;
      registrationCode: string;
    };
  }
  | { ok: false; fields: Record<string, string> } {
  const fields: Record<string, string> = {};

  const fullName = typeof body.fullName === "string"
    ? body.fullName.trim()
    : "";
  if (!fullName) {
    fields.fullName = "Full name is required.";
  } else if (fullName.length < 2 || fullName.length > 200) {
    fields.fullName = "Full name must be between 2 and 200 characters.";
  }

  const email = typeof body.email === "string"
    ? body.email.trim().toLowerCase()
    : "";
  if (!email) {
    fields.email = "Email address is required.";
  } else if (email.length > 254 || !EMAIL_PATTERN.test(email)) {
    fields.email = "Enter a valid email address.";
  }

  const password = typeof body.password === "string" ? body.password : "";
  if (!password) {
    fields.password = "Password is required.";
  } else if (password.length < MIN_PASSWORD_LENGTH) {
    fields.password =
      `Password must be at least ${MIN_PASSWORD_LENGTH} characters.`;
  } else if (password.length > MAX_PASSWORD_LENGTH) {
    fields.password =
      `Password must be ${MAX_PASSWORD_LENGTH} characters or fewer.`;
  } else if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) {
    fields.password =
      "Password must include at least one letter and one number.";
  }

  if (body.confirmPassword !== undefined) {
    const confirmPassword = typeof body.confirmPassword === "string"
      ? body.confirmPassword
      : "";
    if (!confirmPassword) {
      fields.confirmPassword = "Confirm your password.";
    } else if (confirmPassword !== password) {
      fields.confirmPassword = "Passwords do not match.";
    }
  }

  const registrationCode = typeof body.registrationCode === "string"
    ? body.registrationCode.trim()
    : "";
  if (!registrationCode) {
    fields.registrationCode = "Registration code is required.";
  } else if (!REGISTRATION_CODE_PATTERN.test(registrationCode)) {
    fields.registrationCode = "Registration code must be exactly 6 digits.";
  }

  if (Object.keys(fields).length > 0) {
    return { ok: false, fields };
  }

  return {
    ok: true,
    data: { fullName, email, password, registrationCode },
  };
}

/**
 * TEMPORARY PREVIEW DEMO REGISTRATION ENDPOINT.
 *
 * Security notice:
 * - This is NOT email ownership verification. It checks a server-configured
 *   shared 6-digit code (`PREVIEW_REGISTRATION_CODE`) behind an explicit kill
 *   switch (`PREVIEW_REGISTRATION_ENABLED=true`).
 * - Creates a real standard Supabase Auth user (`email_confirm: true`) via the
 *   server-only Admin Auth API so `on_auth_user_created` and RLS operate
 *   normally. Never sets privileged roles or `app_metadata`.
 * - CORS allowlisting is enforced for browser ergonomics, NOT as a security
 *   boundary. Disable `PREVIEW_REGISTRATION_ENABLED` immediately after the demo.
 */
export async function handlePreviewRegisterRequest(
  req: Request,
  depsOverrides: Partial<PreviewRegisterDeps> = {},
): Promise<Response> {
  const preflight = handleCorsPreflight(req, { publicEndpoint: true });
  if (preflight) {
    return preflight;
  }

  if (req.method !== "POST") {
    return publicErrorResponse(
      req,
      "METHOD_NOT_ALLOWED",
      `Method ${req.method} is not allowed. Use POST.`,
      405,
    );
  }

  const deps: PreviewRegisterDeps = {
    ...DEFAULT_DEPS,
    ...depsOverrides,
  };

  const enabledFlag = deps.getEnv("PREVIEW_REGISTRATION_ENABLED");
  const configuredCode = deps.getEnv("PREVIEW_REGISTRATION_CODE");

  if (
    enabledFlag?.trim().toLowerCase() !== "true" ||
    !configuredCode ||
    !REGISTRATION_CODE_PATTERN.test(configuredCode.trim())
  ) {
    return publicErrorResponse(
      req,
      "PREVIEW_REGISTRATION_DISABLED",
      "Temporary preview registration is currently disabled.",
      403,
    );
  }

  const parsed = await readBoundedJson(req);
  if (!parsed.ok) {
    return publicErrorResponse(req, parsed.code, parsed.message, parsed.status);
  }

  const validation = validateRequestPayload(parsed.value);
  if (!validation.ok) {
    return publicErrorResponse(
      req,
      "VALIDATION_ERROR",
      "Please check the highlighted registration fields.",
      400,
      { fields: validation.fields },
    );
  }

  const { fullName, email, password, registrationCode } = validation.data;

  if (!timingSafeEqualStrings(registrationCode, configuredCode.trim())) {
    return publicErrorResponse(
      req,
      "INVALID_REGISTRATION_CODE",
      "Invalid registration code. Enter the 6-digit temporary preview code.",
      403,
    );
  }

  let result: CreatePreviewUserResult;
  try {
    result = await deps.createUser({ fullName, email, password });
  } catch {
    return publicErrorResponse(
      req,
      "REGISTRATION_FAILED",
      "Unable to create your account right now. Please try again.",
      502,
    );
  }

  if (result.error) {
    if (isDuplicateAccountError(result.error)) {
      return publicErrorResponse(
        req,
        "ACCOUNT_EXISTS",
        "An account with this email address already exists. Please sign in instead.",
        409,
      );
    }

    if (isAuthValidationError(result.error)) {
      return publicErrorResponse(
        req,
        "REGISTRATION_VALIDATION_FAILED",
        "Please enter a valid email address and a stronger password.",
        400,
      );
    }

    return publicErrorResponse(
      req,
      "REGISTRATION_FAILED",
      "Unable to create your account right now. Please try again.",
      502,
    );
  }

  if (!result.user) {
    return publicErrorResponse(
      req,
      "REGISTRATION_FAILED",
      "Unable to create your account right now. Please try again.",
      502,
    );
  }

  return publicJsonResponse(
    req,
    {
      ok: true,
      user: {
        id: result.user.id,
        email: result.user.email,
      },
      previewShortcut: true,
    },
    201,
    NO_STORE_HEADERS,
  );
}
