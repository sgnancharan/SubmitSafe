import type { EmailOtpType, SupabaseClient } from "@supabase/supabase-js";
import {
  buildAuthCallbackUrl,
  EMAIL_OTP_LENGTH,
  normalizeEmailOtpToken,
  normalizePreviewRegistrationCode,
  PREVIEW_REGISTRATION_CODE_LENGTH,
} from "./auth-helpers";
import { createClient } from "./client";
import { getSupabasePublicEnv, type SupabasePublicEnv } from "./env";

export {
  buildAuthCallbackUrl,
  EMAIL_OTP_LENGTH,
  normalizeEmailOtpToken,
  normalizePreviewRegistrationCode,
  PREVIEW_REGISTRATION_CODE_LENGTH,
};

export interface AuthActionResult {
  ok: boolean;
  message?: string;
  requiresEmailConfirmation?: boolean;
  emailUnconfirmed?: boolean;
  accountExists?: boolean;
  accountCreated?: boolean;
  fieldErrors?: Record<string, string>;
}

/**
 * Registers a real Supabase Auth user through the temporary `preview-register`
 * Edge Function (server-side code verification + Admin Auth API) and then signs
 * in via `signInWithPassword` to establish a valid cookie-backed SSR session.
 *
 * Uses only browser-safe public Supabase config (`url` + `anonKey`).
 */
export async function registerWithPreviewCode(
  params: {
    fullName: string;
    email: string;
    password: string;
    confirmPassword: string;
    registrationCode: string;
  },
  options: {
    client?: SupabaseClient;
    fetchImpl?: typeof fetch;
    publicEnv?: SupabasePublicEnv;
  } = {},
): Promise<AuthActionResult> {
  const normalizedCode = normalizePreviewRegistrationCode(
    params.registrationCode,
  );
  if (!normalizedCode) {
    const message = `Registration code must be exactly ${PREVIEW_REGISTRATION_CODE_LENGTH} digits.`;
    return {
      ok: false,
      message,
      fieldErrors: { registrationCode: message },
    };
  }

  const publicEnv = options.publicEnv ?? getSupabasePublicEnv();
  const fetchImpl = options.fetchImpl ?? fetch;
  const endpoint = `${publicEnv.url.replace(/\/+$/, "")}/functions/v1/preview-register`;
  const normalizedEmail = params.email.trim().toLowerCase();

  let response: Response;
  try {
    response = await fetchImpl(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        apikey: publicEnv.anonKey,
      },
      body: JSON.stringify({
        fullName: params.fullName.trim(),
        email: normalizedEmail,
        password: params.password,
        confirmPassword: params.confirmPassword,
        registrationCode: normalizedCode,
      }),
    });
  } catch {
    return {
      ok: false,
      message:
        "A network error occurred while creating your account. Please try again.",
    };
  }

  let payload: {
    ok?: boolean;
    error?: {
      code?: string;
      message?: string;
      details?: { fields?: Record<string, string> };
    };
  } | null = null;

  try {
    payload = await response.json();
  } catch {
    payload = null;
  }

  if (!response.ok || !payload?.ok) {
    const code = payload?.error?.code;
    const message =
      payload?.error?.message ??
      "Unable to create your account right now. Please try again.";

    if (code === "ACCOUNT_EXISTS" || response.status === 409) {
      return { ok: false, message, accountExists: true };
    }

    if (code === "INVALID_REGISTRATION_CODE") {
      return {
        ok: false,
        message,
        fieldErrors: { registrationCode: message },
      };
    }

    if (code === "VALIDATION_ERROR" && payload?.error?.details?.fields) {
      return {
        ok: false,
        message,
        fieldErrors: payload.error.details.fields,
      };
    }

    return { ok: false, message };
  }

  const client = options.client ?? createClient();
  const signInResult = await signInWithPassword(
    {
      email: normalizedEmail,
      password: params.password,
    },
    client,
  );

  if (!signInResult.ok) {
    return {
      ok: false,
      accountCreated: true,
      message:
        "Your account was created, but automatic sign-in failed. Please sign in with your email and password.",
    };
  }

  return { ok: true, requiresEmailConfirmation: false };
}

export async function signUpWithPassword(
  params: {
    email: string;
    password: string;
    fullName?: string;
    redirectOrigin: string;
  },
  client: SupabaseClient = createClient(),
): Promise<AuthActionResult> {
  const fullName = params.fullName?.trim();
  const { data, error } = await client.auth.signUp({
    email: params.email.trim(),
    password: params.password,
    options: {
      emailRedirectTo: buildAuthCallbackUrl(params.redirectOrigin, "/dashboard"),
      ...(fullName ? { data: { full_name: fullName } } : {}),
    },
  });

  if (error) {
    return { ok: false, message: error.message };
  }

  return {
    ok: true,
    requiresEmailConfirmation: !data.session,
  };
}

export async function signInWithPassword(
  params: { email: string; password: string },
  client: SupabaseClient = createClient(),
): Promise<AuthActionResult> {
  const { error } = await client.auth.signInWithPassword({
    email: params.email.trim(),
    password: params.password,
  });

  if (error) {
    const emailUnconfirmed = /email not confirmed/i.test(error.message);
    return {
      ok: false,
      message: emailUnconfirmed
        ? "Your email address is not confirmed yet. Enter your 8-digit verification code or resend the confirmation email."
        : "Invalid email or password.",
      emailUnconfirmed,
    };
  }

  return { ok: true };
}

export async function verifyEmailOtp(
  params: {
    email: string;
    token: string;
    type?: EmailOtpType;
  },
  client: SupabaseClient = createClient(),
): Promise<AuthActionResult> {
  const normalizedToken = normalizeEmailOtpToken(params.token);
  if (!normalizedToken) {
    return {
      ok: false,
      message: `Verification code must be ${EMAIL_OTP_LENGTH} digits.`,
    };
  }

  const { error } = await client.auth.verifyOtp({
    email: params.email.trim(),
    token: normalizedToken,
    type: params.type ?? "signup",
  });

  if (error) {
    const isExpired = /expired/i.test(error.message);
    return {
      ok: false,
      message: isExpired
        ? "This verification code has expired. Request a new code below."
        : "Invalid verification code. Double-check the 8-digit code from your email.",
    };
  }

  return { ok: true };
}

export async function resendVerificationEmail(
  params: { email: string; redirectOrigin: string },
  client: SupabaseClient = createClient(),
): Promise<AuthActionResult> {
  const { error } = await client.auth.resend({
    type: "signup",
    email: params.email.trim(),
    options: {
      emailRedirectTo: buildAuthCallbackUrl(params.redirectOrigin, "/dashboard"),
    },
  });

  if (error) {
    return { ok: false, message: error.message };
  }

  return { ok: true };
}

export async function requestPasswordReset(
  params: { email: string; redirectOrigin: string; nextPath?: string },
  client: SupabaseClient = createClient(),
): Promise<AuthActionResult> {
  const { error } = await client.auth.resetPasswordForEmail(
    params.email.trim(),
    {
      redirectTo: buildAuthCallbackUrl(
        params.redirectOrigin,
        params.nextPath ?? "/reset-password",
      ),
    },
  );

  if (error) {
    return { ok: false, message: error.message };
  }

  return { ok: true };
}

export async function updatePassword(
  newPassword: string,
  client: SupabaseClient = createClient(),
): Promise<AuthActionResult> {
  const { error } = await client.auth.updateUser({
    password: newPassword,
  });

  if (error) {
    return { ok: false, message: error.message };
  }

  return { ok: true };
}

export async function signOut(
  client: SupabaseClient = createClient(),
): Promise<AuthActionResult> {
  const { error } = await client.auth.signOut();

  if (error) {
    return { ok: false, message: error.message };
  }

  return { ok: true };
}
