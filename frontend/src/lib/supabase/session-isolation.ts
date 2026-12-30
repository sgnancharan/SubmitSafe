import { sanitizeNextPath } from "./auth-helpers";

/**
 * Only the auth/OTP helper keys stored by LoginForm and VerifyEmailForm.
 * Cleared on successful sign-out without touching unrelated browser storage.
 */
export const PENDING_VERIFICATION_SESSION_KEYS = [
  "submitsafe.pending_verification_email",
  "submitsafe.pending_verification_sent_at",
] as const;

export interface SessionStorageLike {
  removeItem: (key: string) => void;
}

export function clearPendingVerificationSessionStorage(
  storage?: SessionStorageLike | null,
): void {
  const target =
    storage !== undefined
      ? storage
      : typeof window !== "undefined"
        ? window.sessionStorage
        : null;

  if (!target) {
    return;
  }

  for (const key of PENDING_VERIFICATION_SESSION_KEYS) {
    try {
      target.removeItem(key);
    } catch {
      // Ignore storage access errors in restricted browser contexts.
    }
  }
}

export interface SignOutTransitionResult {
  ok: boolean;
  error?: string;
}

export async function performSignOutTransition(params: {
  signOutFn: () => Promise<{ ok: boolean; message?: string }>;
  navigate: (url: string) => void;
  storage?: SessionStorageLike | null;
}): Promise<SignOutTransitionResult> {
  let result: { ok: boolean; message?: string };
  try {
    result = await params.signOutFn();
  } catch {
    return {
      ok: false,
      error: "Unable to sign out right now. Please try again.",
    };
  }

  if (!result.ok) {
    return {
      ok: false,
      error:
        result.message?.trim() ||
        "Unable to sign out right now. Please try again.",
    };
  }

  clearPendingVerificationSessionStorage(params.storage);
  params.navigate("/login");
  return { ok: true };
}

export function resolvePostSignInUrl(rawNext: string | null | undefined): string {
  return sanitizeNextPath(rawNext, "/dashboard");
}

export interface SessionFenceState {
  activeUserId: string | null;
  epoch: number;
}

export function createSessionFenceState(
  activeUserId: string | null,
  epoch = 1,
): SessionFenceState {
  return { activeUserId, epoch };
}

export function advanceSessionFence(
  state: SessionFenceState,
  nextUserId: string | null,
): SessionFenceState {
  return {
    activeUserId: nextUserId,
    epoch: state.epoch + 1,
  };
}

/**
 * Returns true only when an async response belongs to the currently active
 * authenticated user AND the exact request epoch that initiated it.
 */
export function isRequestForActiveSession(
  current: SessionFenceState,
  requestUserId: string | null,
  requestEpoch: number,
): boolean {
  if (!current.activeUserId || !requestUserId) {
    return false;
  }
  return current.activeUserId === requestUserId && current.epoch === requestEpoch;
}

export function shouldResetScopedChatState(
  previous: { userId: string | null; scopeId?: string | null },
  next: { userId: string | null; scopeId?: string | null },
): boolean {
  return previous.userId !== next.userId || previous.scopeId !== next.scopeId;
}

export function createEmptyResearchPanelState() {
  return {
    conversation: null,
    bundle: null,
    history: [] as unknown[],
    researchStartedConvId: null as string | null,
    researchSuccess: null as string | null,
    error: null as string | null,
    uploadTargetReqId: null as string | null,
    showAllSources: false,
    startingResearch: false,
    runningSteps: false,
    updatingReqId: null as string | null,
  };
}

export function shouldResetOnAuthStateChange(params: {
  event: string;
  activeUserId: string | null;
  nextUserId: string | null;
}): boolean {
  const { event, activeUserId, nextUserId } = params;
  return (
    event === "SIGNED_OUT" ||
    Boolean(activeUserId && nextUserId !== activeUserId)
  );
}

export interface RequestControllerRegistry {
  register: () => AbortController;
  release: (controller: AbortController) => void;
  abortAll: () => void;
  size: () => number;
}

export function createRequestControllerRegistry(): RequestControllerRegistry {
  const controllers = new Set<AbortController>();
  return {
    register() {
      const controller = new AbortController();
      controllers.add(controller);
      return controller;
    },
    release(controller) {
      controllers.delete(controller);
    },
    abortAll() {
      for (const controller of controllers) {
        controller.abort();
      }
      controllers.clear();
    },
    size() {
      return controllers.size;
    },
  };
}

export function isAbortError(error: unknown): boolean {
  if (!error || typeof error !== "object") {
    return false;
  }
  const err = error as { name?: unknown };
  return err.name === "AbortError";
}
