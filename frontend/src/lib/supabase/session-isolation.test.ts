import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import {
  advanceSessionFence,
  clearPendingVerificationSessionStorage,
  createEmptyResearchPanelState,
  createRequestControllerRegistry,
  createSessionFenceState,
  isAbortError,
  isRequestForActiveSession,
  PENDING_VERIFICATION_SESSION_KEYS,
  performSignOutTransition,
  resolvePostSignInUrl,
  shouldResetOnAuthStateChange,
  shouldResetScopedChatState,
} from "./session-isolation";

const SRC_ROOT = path.resolve(__dirname, "../../../../src");

function makeMemoryStorage(initial: Record<string, string>) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    removeItem(key: string) {
      data.delete(key);
    },
  };
}

describe("cross-account sign-out and sign-in boundaries", () => {
  it("does not clear storage or redirect when signOut fails", async () => {
    const storage = makeMemoryStorage({
      "submitsafe.pending_verification_email": "alice@example.edu",
      "submitsafe.pending_verification_sent_at": "12345",
      "unrelated.preference": "keep-me",
    });
    const navigated: string[] = [];

    const result = await performSignOutTransition({
      signOutFn: async () => ({
        ok: false,
        message: "Network timeout while signing out.",
      }),
      navigate: (url) => navigated.push(url),
      storage,
    });

    assert.equal(result.ok, false);
    assert.equal(result.error, "Network timeout while signing out.");
    assert.deepEqual(navigated, []);
    assert.equal(
      storage.data.get("submitsafe.pending_verification_email"),
      "alice@example.edu",
    );
    assert.equal(storage.data.get("unrelated.preference"), "keep-me");
  });

  it("handles thrown signOut errors without redirecting", async () => {
    const navigated: string[] = [];
    const result = await performSignOutTransition({
      signOutFn: async () => {
        throw new Error("boom");
      },
      navigate: (url) => navigated.push(url),
      storage: null,
    });
    assert.equal(result.ok, false);
    assert.deepEqual(navigated, []);
  });

  it("clears only pending verification sessionStorage keys and redirects to /login on successful sign-out", async () => {
    const storage = makeMemoryStorage({
      "submitsafe.pending_verification_email": "alice@example.edu",
      "submitsafe.pending_verification_sent_at": "12345",
      "unrelated.ui.theme": "porcelain",
    });
    const navigated: string[] = [];

    const result = await performSignOutTransition({
      signOutFn: async () => ({ ok: true }),
      navigate: (url) => navigated.push(url),
      storage,
    });

    assert.equal(result.ok, true);
    assert.deepEqual(navigated, ["/login"]);
    for (const key of PENDING_VERIFICATION_SESSION_KEYS) {
      assert.equal(storage.data.has(key), false);
    }
    assert.equal(storage.data.get("unrelated.ui.theme"), "porcelain");

    // Direct helper safety
    clearPendingVerificationSessionStorage(null);
  });

  it("validates post-sign-in destination and blocks open redirects", () => {
    assert.equal(resolvePostSignInUrl("/dashboard"), "/dashboard");
    assert.equal(
      resolvePostSignInUrl("/dashboard/applications/abc-123"),
      "/dashboard/applications/abc-123",
    );
    assert.equal(resolvePostSignInUrl("https://evil.example"), "/dashboard");
    assert.equal(resolvePostSignInUrl("//evil.example"), "/dashboard");
    assert.equal(resolvePostSignInUrl(null), "/dashboard");
  });
});

describe("cross-account chat and research request fencing", () => {
  it("clears all A-specific research/chat state and rejects late responses after User A -> User B switch", () => {
    const fenceA = createSessionFenceState("user-a", 1);
    assert.equal(isRequestForActiveSession(fenceA, "user-a", 1), true);

    // User A signs out -> state cleared & fence advances
    const fenceSignedOut = advanceSessionFence(fenceA, null);
    assert.equal(isRequestForActiveSession(fenceSignedOut, "user-a", 1), false);
    assert.equal(isRequestForActiveSession(fenceSignedOut, null, 2), false);

    // User B signs in -> late response from User A MUST be rejected
    const fenceB = advanceSessionFence(fenceSignedOut, "user-b");
    assert.equal(isRequestForActiveSession(fenceB, "user-a", 1), false);
    assert.equal(isRequestForActiveSession(fenceB, "user-b", 1), false);
    assert.equal(isRequestForActiveSession(fenceB, "user-b", 3), true);

    // Switching back to User A with an older epoch MUST also reject old A requests
    const fenceAReturn = advanceSessionFence(fenceB, "user-a");
    assert.equal(isRequestForActiveSession(fenceAReturn, "user-a", 1), false);
    assert.equal(isRequestForActiveSession(fenceAReturn, "user-b", 3), false);
    assert.equal(isRequestForActiveSession(fenceAReturn, "user-a", 4), true);

    const cleared = createEmptyResearchPanelState();
    assert.equal(cleared.conversation, null);
    assert.equal(cleared.bundle, null);
    assert.deepEqual(cleared.history, []);
    assert.equal(cleared.researchStartedConvId, null);
    assert.equal(cleared.researchSuccess, null);
    assert.equal(cleared.error, null);
  });

  it("resets assistant conversation state on either userId or applicationId change", () => {
    assert.equal(
      shouldResetScopedChatState(
        { userId: "user-a", scopeId: "app-1" },
        { userId: "user-a", scopeId: "app-1" },
      ),
      false,
    );
    assert.equal(
      shouldResetScopedChatState(
        { userId: "user-a", scopeId: "app-1" },
        { userId: "user-b", scopeId: "app-1" },
      ),
      true,
    );
    assert.equal(
      shouldResetScopedChatState(
        { userId: "user-a", scopeId: "app-1" },
        { userId: "user-a", scopeId: "app-2" },
      ),
      true,
    );
    assert.equal(
      shouldResetScopedChatState(
        { userId: "user-a", scopeId: "app-1" },
        { userId: null, scopeId: "app-1" },
      ),
      true,
    );
  });

  it("recognizes AbortError cleanly", () => {
    const abortErr = new Error("aborted");
    abortErr.name = "AbortError";
    assert.equal(isAbortError(abortErr), true);
    assert.equal(isAbortError(new Error("network")), false);
    assert.equal(isAbortError(null), false);
  });

  it("aborts all overlapping requests on account switch and rejects late responses", async () => {
    const registry = createRequestControllerRegistry();
    let fence = createSessionFenceState("user-a", 1);

    const bootstrapCtrl = registry.register();
    const continueCtrl = registry.register();
    const trackingCtrl = registry.register();
    const historyCtrl = registry.register();
    assert.equal(registry.size(), 4);

    // Completing one request removes only that controller.
    registry.release(trackingCtrl);
    assert.equal(registry.size(), 3);

    // Simulate User A -> null/User B switch: abort every active request & advance epoch.
    registry.abortAll();
    fence = advanceSessionFence(fence, "user-b");

    assert.equal(registry.size(), 0);
    assert.equal(bootstrapCtrl.signal.aborted, true);
    assert.equal(continueCtrl.signal.aborted, true);
    assert.equal(historyCtrl.signal.aborted, true);
    assert.equal(trackingCtrl.signal.aborted, false);

    // Late resolution from aborted User A history request must never overwrite User B state.
    let stateOwner = "user-b";
    const lateUserAResponse = Promise.resolve("user-a-job-bundle").then(
      (payload) => {
        if (isRequestForActiveSession(fence, "user-a", 1)) {
          stateOwner = payload;
        }
      },
    );
    await lateUserAResponse;
    assert.equal(stateOwner, "user-b");
  });

  it("resets auth-scoped state on SIGNED_OUT, user mismatch, and null session when a user was active", () => {
    assert.equal(
      shouldResetOnAuthStateChange({
        event: "SIGNED_OUT",
        activeUserId: "user-a",
        nextUserId: null,
      }),
      true,
    );
    assert.equal(
      shouldResetOnAuthStateChange({
        event: "INITIAL_SESSION",
        activeUserId: "user-a",
        nextUserId: null,
      }),
      true,
    );
    assert.equal(
      shouldResetOnAuthStateChange({
        event: "TOKEN_REFRESHED",
        activeUserId: "user-a",
        nextUserId: "user-b",
      }),
      true,
    );
    assert.equal(
      shouldResetOnAuthStateChange({
        event: "TOKEN_REFRESHED",
        activeUserId: "user-a",
        nextUserId: "user-a",
      }),
      false,
    );
    assert.equal(
      shouldResetOnAuthStateChange({
        event: "INITIAL_SESSION",
        activeUserId: null,
        nextUserId: null,
      }),
      false,
    );
  });
});

describe("authenticated component wiring guards", () => {
  it("enforces user.id keying, full-page auth transitions, auth subscriptions, and AbortSignal support", () => {
    const dashboardPage = readFileSync(
      path.join(SRC_ROOT, "app/dashboard/page.tsx"),
      "utf8",
    );
    assert.match(dashboardPage, /key=\{user\.id\}/);
    assert.match(dashboardPage, /userId=\{user\.id\}/);

    const dashboardApps = readFileSync(
      path.join(SRC_ROOT, "components/dashboard/dashboard-applications.tsx"),
      "utf8",
    );
    assert.match(dashboardApps, /initialApplications !== trackedInitialApps/);
    assert.match(dashboardApps, /<ResearchWorkspacePanel\s+key=\{userId/);

    const appPage = readFileSync(
      path.join(SRC_ROOT, "app/dashboard/applications/[id]/page.tsx"),
      "utf8",
    );
    assert.match(appPage, /key=\{user\.id\}/);
    assert.match(appPage, /userId=\{user\.id\}/);

    const workspace = readFileSync(
      path.join(SRC_ROOT, "components/workspace/application-workspace.tsx"),
      "utf8",
    );
    assert.match(workspace, /shouldResetScopedChatState/);
    assert.match(workspace, /shouldResetOnAuthStateChange/);
    assert.match(workspace, /onAuthStateChange/);
    assert.match(workspace, /subscription\.unsubscribe\(\)/);

    const researchPanel = readFileSync(
      path.join(SRC_ROOT, "components/research/research-workspace-panel.tsx"),
      "utf8",
    );
    assert.match(researchPanel, /onAuthStateChange/);
    assert.match(researchPanel, /shouldResetOnAuthStateChange/);
    assert.match(researchPanel, /subscription\.unsubscribe\(\)/);
    assert.match(researchPanel, /isRequestForActiveSession/);
    assert.match(researchPanel, /activeControllersRef = React\.useRef<Set<AbortController>>/);
    assert.match(researchPanel, /handleSelectHistoryJob\(item\.id\)/);
    assert.doesNotMatch(researchPanel, /fetchResearchJob\(item\.id\)\.then/);
    assert.match(researchPanel, /key=\{`\$\{userId/);

    const researchClient = readFileSync(
      path.join(SRC_ROOT, "lib/research/client.ts"),
      "utf8",
    );
    assert.match(researchClient, /signal\?: AbortSignal/);
    assert.match(researchClient, /SESSION_CHANGED/);

    const signOutBtn = readFileSync(
      path.join(SRC_ROOT, "components/dashboard/sign-out-button.tsx"),
      "utf8",
    );
    assert.match(signOutBtn, /performSignOutTransition/);
    assert.match(signOutBtn, /window\.location\.assign/);
    assert.match(signOutBtn, /role="alert"/);

    const loginForm = readFileSync(
      path.join(SRC_ROOT, "components/auth/login-form.tsx"),
      "utf8",
    );
    assert.match(loginForm, /window\.location\.assign\(safeNext\)/);
  });
});
