import type { EmailOtpType, SupabaseClient } from "@supabase/supabase-js";
import {
  buildAuthCallbackUrl,
  EMAIL_OTP_LENGTH,
  normalizeEmailOtpToken,
} from "./auth-helpers";
import { createClient } from "./client";

export { buildAuthCallbackUrl, EMAIL_OTP_LENGTH, normalizeEmailOtpToken };

export interface AuthActionResult {
  ok: boolean;
  message?: string;
  requiresEmailConfirmation?: boolean;
  emailUnconfirmed?: boolean;
}

export async function registerWithPreviewCode(
  params: {
    fullName: string;
    email: string;
    password: string;
    code: string;
  },
  client: SupabaseClient = createClient(),
): Promise<AuthActionResult> {
  const { error } = await client.functions.invoke("preview-register", {
    body: {
      fullName: params.fullName.trim(),
      email: params.email.trim().toLowerCase(),
      password: params.password,
      code: params.code,
    },
  });

  if (error) {
    const context = error.context as { json?: () => Promise<{ error?: { message?: string } }> } | undefined;
    let message = "Unable to complete preview registration. Check the registration code and try again.";
    try {
      const payload = await context?.json?.();
      if (payload?.error?.message) message = payload.error.message;
    } catch {
      // Keep the safe generic message when the response body is unavailable.
    }
    return { ok: false, message };
  }

  const { error: signInError } = await client.auth.signInWithPassword({
    email: params.email.trim().toLowerCase(),
    password: params.password,
  });
  if (signInError) {
    return {
      ok: false,
      message: "Your account was created, but automatic sign-in failed. Please sign in with your email and password.",
    };
  }

  return { ok: true };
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
