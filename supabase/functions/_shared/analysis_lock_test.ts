import type { SupabaseClient } from "@supabase/supabase-js";
import {
  acquireApplicationAnalysisLock,
  persistFencedVerificationRun,
  releaseApplicationAnalysisLock,
  renewApplicationAnalysisLock,
  StaleAnalysisLockError,
} from "./analysis_lock.ts";

function assert(condition: boolean, message: string): asserts condition {
  if (!condition) {
    throw new Error(message);
  }
}

interface LockRow {
  application_id: string;
  user_id: string;
  lock_token: string;
  lock_generation: number;
  expires_at_ms: number;
}

interface RunRow {
  id: string;
  application_id: string;
  is_stale: boolean;
  summary: string;
}

function createSimulatedFencedServiceClient(options: {
  ownedApps: Record<string, string>;
  nowMs?: () => number;
}) {
  const locks = new Map<string, LockRow>();
  const runs: RunRow[] = [];
  const findings: Array<Record<string, unknown>> = [];
  const nowMs = options.nowMs ?? (() => Date.now());

  const client = {
    rpc: (fnName: string, args: Record<string, unknown>) => {
      const appId = String(args.p_application_id ?? "");
      const userId = String(args.p_user_id ?? "");
      const lockToken = String(args.p_lock_token ?? "");

      if (fnName === "acquire_application_analysis_lock") {
        if (options.ownedApps[appId] !== userId) {
          return Promise.resolve({
            data: null,
            error: { message: "Application not found or not owned by user." },
          });
        }

        const leaseSecs = Number(args.p_lease_seconds ?? 180);
        const currentNow = nowMs();
        const nextExpiryMs = currentNow + leaseSecs * 1000;
        const existing = locks.get(appId);

        if (!existing || existing.expires_at_ms <= currentNow) {
          const nextGen = existing ? existing.lock_generation + 1 : 1;
          locks.set(appId, {
            application_id: appId,
            user_id: userId,
            lock_token: lockToken,
            lock_generation: nextGen,
            expires_at_ms: nextExpiryMs,
          });
          return Promise.resolve({
            data: [
              {
                acquired: true,
                expires_at: new Date(nextExpiryMs).toISOString(),
              },
            ],
            error: null,
          });
        }

        return Promise.resolve({
          data: [
            {
              acquired: false,
              expires_at: new Date(existing.expires_at_ms).toISOString(),
            },
          ],
          error: null,
        });
      }

      if (fnName === "renew_application_analysis_lock") {
        const leaseSecs = Number(args.p_lease_seconds ?? 180);
        const currentNow = nowMs();
        const existing = locks.get(appId);
        if (
          existing &&
          existing.user_id === userId &&
          existing.lock_token === lockToken &&
          existing.expires_at_ms > currentNow
        ) {
          existing.expires_at_ms = currentNow + leaseSecs * 1000;
          return Promise.resolve({
            data: [
              {
                valid: true,
                lock_generation: existing.lock_generation,
                expires_at: new Date(existing.expires_at_ms).toISOString(),
              },
            ],
            error: null,
          });
        }
        return Promise.resolve({
          data: [{ valid: false, lock_generation: null, expires_at: null }],
          error: null,
        });
      }

      if (fnName === "persist_fenced_verification_run") {
        const currentNow = nowMs();
        const existing = locks.get(appId);
        if (
          !existing ||
          existing.user_id !== userId ||
          existing.lock_token !== lockToken ||
          existing.expires_at_ms <= currentNow
        ) {
          return Promise.resolve({
            data: null,
            error: { message: "STALE_ANALYSIS_LOCK", code: "40001" },
          });
        }

        const runId = `run-${runs.length + 1}`;
        let invalidatedCount = 0;
        if (args.p_invalidate_previous === true) {
          for (const r of runs) {
            if (r.application_id === appId && !r.is_stale) {
              r.is_stale = true;
              invalidatedCount++;
            }
          }
        }

        runs.push({
          id: runId,
          application_id: appId,
          is_stale: false,
          summary: String(args.p_summary ?? ""),
        });

        const inputFindings = Array.isArray(args.p_findings)
          ? (args.p_findings as Array<Record<string, unknown>>)
          : [];
        const insertedFindings = inputFindings.map((f, idx) => {
          const row = {
            id: `finding-${runs.length}-${idx + 1}`,
            verification_run_id: runId,
            finding_type: f.findingType,
            severity: f.severity,
            description: f.description,
          };
          findings.push(row);
          return row;
        });

        return Promise.resolve({
          data: [
            {
              verification_run_id: runId,
              invalidated_run_count: invalidatedCount,
              findings: insertedFindings,
            },
          ],
          error: null,
        });
      }

      if (fnName === "release_application_analysis_lock") {
        const existing = locks.get(appId);
        if (
          existing &&
          existing.user_id === userId &&
          existing.lock_token === lockToken
        ) {
          locks.delete(appId);
          return Promise.resolve({ data: true, error: null });
        }
        return Promise.resolve({ data: false, error: null });
      }

      return Promise.resolve({
        data: null,
        error: { message: `Unknown RPC ${fnName}` },
      });
    },
  } as unknown as SupabaseClient;

  return { client, locks, runs, findings };
}

Deno.test("acquireApplicationAnalysisLock allows one active lock per application and blocks concurrent acquisition", async () => {
  const { client } = createSimulatedFencedServiceClient({
    ownedApps: { "app-1": "user-1", "app-2": "user-1" },
  });

  const first = await acquireApplicationAnalysisLock(client, {
    applicationId: "app-1",
    userId: "user-1",
  });
  assert(first.acquired, "First caller must acquire lock");

  const secondSameApp = await acquireApplicationAnalysisLock(client, {
    applicationId: "app-1",
    userId: "user-1",
  });
  assert(
    !secondSameApp.acquired,
    "Second concurrent caller for same application must be rejected",
  );

  const differentApp = await acquireApplicationAnalysisLock(client, {
    applicationId: "app-2",
    userId: "user-1",
  });
  assert(
    differentApp.acquired,
    "Different applications must acquire locks simultaneously",
  );

  const released = await releaseApplicationAnalysisLock(client, first.lock);
  assert(released, "Owning token must release lock");
});

Deno.test("fencing blocks expired Worker A from persisting or invalidating Worker B after reclaim", async () => {
  let clock = 1_700_000_000_000;
  const { client, locks, runs, findings } = createSimulatedFencedServiceClient({
    ownedApps: { "app-1": "user-1" },
    nowMs: () => clock,
  });

  // Worker A acquires lock with 60s lease.
  const workerA = await acquireApplicationAnalysisLock(client, {
    applicationId: "app-1",
    userId: "user-1",
    leaseSeconds: 60,
  });
  assert(workerA.acquired, "Worker A should acquire lock");

  // Worker A's lease expires.
  clock += 61_000;

  // Worker B reclaims the expired lock (generation increments 1 -> 2).
  const workerB = await acquireApplicationAnalysisLock(client, {
    applicationId: "app-1",
    userId: "user-1",
    leaseSeconds: 180,
  });
  assert(workerB.acquired, "Worker B must reclaim expired lock");
  assert(locks.get("app-1")?.lock_generation === 2, "Expected generation 2");

  // Worker B renews and completes persistence cleanly.
  const renewedB = await renewApplicationAnalysisLock(client, workerB.lock);
  assert(renewedB.valid, "Worker B lease renewal must succeed");

  const persistedB = await persistFencedVerificationRun(client, workerB.lock, {
    overallReadiness: "ready",
    readinessScore: 100,
    scoreBreakdown: { total: 100, max: 100, components: [] },
    summary: "Worker B run",
    findings: [],
    invalidatePrevious: true,
    applicationStatus: "ready",
  });
  assert(persistedB.verificationRunId === "run-1", "Worker B run persisted");

  // Worker A finishes late and attempts to renew, persist, or release.
  const renewedA = await renewApplicationAnalysisLock(client, workerA.lock);
  assert(!renewedA.valid, "Stale Worker A renewal must fail");

  let fencedError = false;
  try {
    await persistFencedVerificationRun(client, workerA.lock, {
      overallReadiness: "not_ready",
      readinessScore: 10,
      scoreBreakdown: { total: 10, max: 100, components: [] },
      summary: "Stale Worker A run",
      findings: [
        {
          documentId: null,
          requirementTemplateId: null,
          findingType: "missing_document",
          severity: "critical",
          description: "Stale finding",
          evidence: {},
          suggestedAction: "",
        },
      ],
      invalidatePrevious: true,
      applicationStatus: "needs_attention",
    });
  } catch (err) {
    fencedError = err instanceof StaleAnalysisLockError;
  }
  assert(fencedError, "Stale Worker A persistence must fail fenced");
  assert(runs.length === 1, "Only Worker B's run may exist");
  assert(runs[0].is_stale === false, "Worker B's run must NOT be marked stale");
  assert(findings.length === 0, "Stale Worker A must persist 0 findings");

  // Worker A tries to release Worker B's lock.
  const releasedByA = await releaseApplicationAnalysisLock(
    client,
    workerA.lock,
  );
  assert(!releasedByA, "Stale Worker A must NOT release Worker B's lock");
  assert(locks.has("app-1"), "Worker B's lock must still remain active");

  // Worker B releases its own lock cleanly.
  const releasedByB = await releaseApplicationAnalysisLock(
    client,
    workerB.lock,
  );
  assert(releasedByB, "Worker B must release its own lock");
});

Deno.test("acquireApplicationAnalysisLock rejects cross-user ownership mismatch", async () => {
  const { client } = createSimulatedFencedServiceClient({
    ownedApps: { "app-1": "user-1" },
  });

  let threw = false;
  try {
    await acquireApplicationAnalysisLock(client, {
      applicationId: "app-1",
      userId: "user-attacker",
    });
  } catch {
    threw = true;
  }
  assert(threw, "Lock acquisition must reject unowned application");
});
