export const EMAIL_OTP_LENGTH = 8;
export const PREVIEW_REGISTRATION_CODE_LENGTH = 6;
export const MIN_PASSWORD_LENGTH = 8;
export const MAX_PASSWORD_LENGTH = 128;
export const RESEND_COOLDOWN_SECONDS = 60;

const OTP_PATTERN = new RegExp(`^\\d{${EMAIL_OTP_LENGTH}}$`);
const PREVIEW_CODE_PATTERN = new RegExp(
  `^\\d{${PREVIEW_REGISTRATION_CODE_LENGTH}}$`,
);
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type VerifyEmailOtpType = "signup" | "email" | "recovery";

/**
 * Ensures post-auth redirect targets stay strictly on-origin relative paths
 * and blocks open-redirect patterns such as `//evil.example` or `/\evil.example`.
 */
export function sanitizeNextPath(
  rawNext: string | null | undefined,
  fallback = "/",
): string {
  if (!rawNext) {
    return fallback;
  }

  const trimmed = rawNext.trim();
  if (
    !trimmed.startsWith("/") ||
    trimmed.startsWith("//") ||
    trimmed.startsWith("/\\") ||
    trimmed.includes("\\")
  ) {
    return fallback;
  }

  try {
    const parsed = new URL(trimmed, "http://localhost");
    if (parsed.origin !== "http://localhost") {
      return fallback;
    }
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return fallback;
  }
}

/**
 * Builds the canonical auth callback URL on the current origin while
 * preserving only safe relative `next` destinations.
 */
export function buildAuthCallbackUrl(origin: string, nextPath = "/"): string {
  const safeNext = sanitizeNextPath(nextPath, "/");
  const callbackUrl = new URL("/auth/callback", origin);
  if (safeNext !== "/") {
    callbackUrl.searchParams.set("next", safeNext);
  }
  return callbackUrl.toString();
}

/**
 * Validates that an email OTP token matches the configured 8-digit format.
 */
export function normalizeEmailOtpToken(token: string): string | null {
  const trimmed = token.trim();
  return OTP_PATTERN.test(trimmed) ? trimmed : null;
}

/**
 * Validates that a temporary preview registration code matches the 6-digit format.
 * Server-side verification in the `preview-register` Edge Function is authoritative.
 */
export function normalizePreviewRegistrationCode(code: string): string | null {
  const trimmed = code.trim();
  return PREVIEW_CODE_PATTERN.test(trimmed) ? trimmed : null;
}

/**
 * Resolves which Supabase OTP type to verify on `/verify-email`.
 * Defaults to `signup` for new-account email confirmation, while allowing
 * explicit `email` or `recovery` flows when requested.
 */
export function resolveVerifyOtpType(
  rawType: string | null | undefined,
): VerifyEmailOtpType {
  if (rawType === "email" || rawType === "recovery") {
    return rawType;
  }
  return "signup";
}

export function validateEmail(email: string): string | null {
  const trimmed = email.trim();
  if (!trimmed) {
    return "Email address is required.";
  }
  if (trimmed.length > 254 || !EMAIL_PATTERN.test(trimmed)) {
    return "Enter a valid email address.";
  }
  return null;
}

export function validatePassword(password: string): string | null {
  if (!password) {
    return "Password is required.";
  }
  if (password.length < MIN_PASSWORD_LENGTH) {
    return `Password must be at least ${MIN_PASSWORD_LENGTH} characters.`;
  }
  if (password.length > MAX_PASSWORD_LENGTH) {
    return `Password must be ${MAX_PASSWORD_LENGTH} characters or fewer.`;
  }
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) {
    return "Password must include at least one letter and one number.";
  }
  return null;
}

export function validateSignupInput(input: {
  fullName: string;
  email: string;
  password: string;
  confirmPassword: string;
}): Record<string, string> {
  const errors: Record<string, string> = {};
  const trimmedName = input.fullName.trim();

  if (!trimmedName) {
    errors.fullName = "Full name is required.";
  } else if (trimmedName.length < 2 || trimmedName.length > 200) {
    errors.fullName = "Full name must be between 2 and 200 characters.";
  }

  const emailError = validateEmail(input.email);
  if (emailError) {
    errors.email = emailError;
  }

  const passwordError = validatePassword(input.password);
  if (passwordError) {
    errors.password = passwordError;
  }

  if (!input.confirmPassword) {
    errors.confirmPassword = "Confirm your password.";
  } else if (input.password !== input.confirmPassword) {
    errors.confirmPassword = "Passwords do not match.";
  }

  return errors;
}

export function validatePreviewRegistrationInput(input: {
  fullName: string;
  email: string;
  password: string;
  confirmPassword: string;
  registrationCode: string;
}): Record<string, string> {
  const errors = validateSignupInput({
    fullName: input.fullName,
    email: input.email,
    password: input.password,
    confirmPassword: input.confirmPassword,
  });

  const trimmedCode = input.registrationCode.trim();
  if (!trimmedCode) {
    errors.registrationCode = "Registration code is required.";
  } else if (!PREVIEW_CODE_PATTERN.test(trimmedCode)) {
    errors.registrationCode = `Registration code must be exactly ${PREVIEW_REGISTRATION_CODE_LENGTH} digits.`;
  }

  return errors;
}

export function validateLoginInput(input: {
  email: string;
  password: string;
}): Record<string, string> {
  const errors: Record<string, string> = {};

  const emailError = validateEmail(input.email);
  if (emailError) {
    errors.email = emailError;
  }

  if (!input.password) {
    errors.password = "Password is required.";
  }

  return errors;
}

export function validatePasswordResetInput(input: {
  password: string;
  confirmPassword: string;
}): Record<string, string> {
  const errors: Record<string, string> = {};

  const passwordError = validatePassword(input.password);
  if (passwordError) {
    errors.password = passwordError;
  }

  if (!input.confirmPassword) {
    errors.confirmPassword = "Confirm your new password.";
  } else if (input.password !== input.confirmPassword) {
    errors.confirmPassword = "Passwords do not match.";
  }

  return errors;
}

export function computeCooldownRemainingSeconds(
  lastSentAtMs: number | null,
  nowMs = Date.now(),
  cooldownSeconds = RESEND_COOLDOWN_SECONDS,
): number {
  if (lastSentAtMs === null || !Number.isFinite(lastSentAtMs)) {
    return 0;
  }
  const elapsedSeconds = Math.floor((nowMs - lastSentAtMs) / 1000);
  if (elapsedSeconds < 0) {
    return cooldownSeconds;
  }
  return Math.max(0, cooldownSeconds - elapsedSeconds);
}

export function parseCooldownSecondsFromError(
  message: string | undefined,
): number | null {
  if (!message) {
    return null;
  }
  const match = /after\s+(\d+)\s+second/i.exec(message);
  if (!match) {
    return null;
  }
  const parsed = Number.parseInt(match[1], 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}
