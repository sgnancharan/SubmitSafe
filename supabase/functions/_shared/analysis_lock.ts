import type { SupabaseClient } from "@supabase/supabase-js";
import type { GeneratedFinding } from "./verification_rules.ts";

export const DEFAULT_ANALYSIS_LOCK_LEASE_SECONDS = 180;

export interface AnalysisLockHandle {
  applicationId: string;
  userId: string;
  lockToken: string;
  expiresAt: string | null;
}

export type AcquireLockResult =
  | { acquired: true; lock: AnalysisLockHandle }
  | { acquired: false; expiresAt: string | null };

export class AnalysisInProgressError extends Error {
  readonly expiresAt: string | null;

  constructor(expiresAt: string | null = null) {
    super("ANALYSIS_IN_PROGRESS");
    this.name = "AnalysisInProgressError";
    this.expiresAt = expiresAt;
  }
}

export class StaleAnalysisLockError extends Error {
  constructor() {
    super("STALE_ANALYSIS_LOCK");
    this.name = "StaleAnalysisLockError";
  }
}

/**
 * Atomically acquires an exclusive server-side lease for an application via
 * PostgreSQL `acquire_application_analysis_lock`. Never uses client-provided tokens.
 */
export async function acquireApplicationAnalysisLock(
  serviceClient: SupabaseClient,
  params: {
    applicationId: string;
    userId: string;
    leaseSeconds?: number;
    lockToken?: string;
  },
): Promise<AcquireLockResult> {
  const lockToken = params.lockToken ?? crypto.randomUUID();
  const leaseSeconds = params.leaseSeconds ??
    DEFAULT_ANALYSIS_LOCK_LEASE_SECONDS;

  const { data, error } = await serviceClient.rpc(
    "acquire_application_analysis_lock",
    {
      p_application_id: params.applicationId,
      p_user_id: params.userId,
      p_lock_token: lockToken,
      p_lease_seconds: leaseSeconds,
    },
  );

  if (error) {
    throw new Error("Unable to acquire application analysis lock.");
  }

  const row = (Array.isArray(data) ? data[0] : data) as
    | { acquired?: unknown; expires_at?: unknown }
    | null
    | undefined;

  if (!row || typeof row.acquired !== "boolean") {
    throw new Error("Unexpected response from analysis lock acquisition.");
  }

  const expiresAt = typeof row.expires_at === "string" ? row.expires_at : null;

  if (!row.acquired) {
    return { acquired: false, expiresAt };
  }

  return {
    acquired: true,
    lock: {
      applicationId: params.applicationId,
      userId: params.userId,
      lockToken,
      expiresAt,
    },
  };
}

/**
 * Extends the active lease only if this worker still holds a non-expired lock
 * matching `(applicationId, userId, lockToken)`. Returns false if ownership was lost.
 */
export async function renewApplicationAnalysisLock(
  serviceClient: SupabaseClient,
  lock: AnalysisLockHandle,
  leaseSeconds = DEFAULT_ANALYSIS_LOCK_LEASE_SECONDS,
): Promise<{ valid: boolean; expiresAt: string | null }> {
  const { data, error } = await serviceClient.rpc(
    "renew_application_analysis_lock",
    {
      p_application_id: lock.applicationId,
      p_user_id: lock.userId,
      p_lock_token: lock.lockToken,
      p_lease_seconds: leaseSeconds,
    },
  );

  if (error) {
    return { valid: false, expiresAt: null };
  }

  const row = (Array.isArray(data) ? data[0] : data) as
    | { valid?: unknown; expires_at?: unknown }
    | null
    | undefined;

  if (!row || row.valid !== true) {
    return { valid: false, expiresAt: null };
  }

  const expiresAt = typeof row.expires_at === "string" ? row.expires_at : null;
  lock.expiresAt = expiresAt;
  return { valid: true, expiresAt };
}

/**
 * Atomically persists a verification run, its findings, prior-run stale flags,
 * and final application status inside a single PostgreSQL transaction fenced by
 * `(applicationId, userId, lockToken)` and active non-expired lease validation.
 */
export async function persistFencedVerificationRun(
  serviceClient: SupabaseClient,
  lock: AnalysisLockHandle,
  params: {
    overallReadiness: string;
    readinessScore: number;
    scoreBreakdown: unknown;
    summary: string;
    findings: GeneratedFinding[];
    invalidatePrevious: boolean;
    applicationStatus: string;
  },
): Promise<{
  verificationRunId: string;
  invalidatedRunCount: number;
  findings: Array<Record<string, unknown>>;
}> {
  const { data, error } = await serviceClient.rpc(
    "persist_fenced_verification_run",
    {
      p_application_id: lock.applicationId,
      p_user_id: lock.userId,
      p_lock_token: lock.lockToken,
      p_overall_readiness: params.overallReadiness,
      p_readiness_score: params.readinessScore,
      p_score_breakdown: params.scoreBreakdown,
      p_summary: params.summary,
      p_findings: params.findings,
      p_invalidate_previous: params.invalidatePrevious,
      p_application_status: params.applicationStatus,
    },
  );

  if (error) {
    const msg = error.message ?? "";
    const code = (error as { code?: string }).code ?? "";
    if (msg.includes("STALE_ANALYSIS_LOCK") || code === "40001") {
      throw new StaleAnalysisLockError();
    }
    throw new Error("Failed to persist verification run.");
  }

  const row = (Array.isArray(data) ? data[0] : data) as
    | {
      verification_run_id?: unknown;
      invalidated_run_count?: unknown;
      findings?: unknown;
    }
    | null
    | undefined;

  if (!row || typeof row.verification_run_id !== "string") {
    throw new Error("Failed to persist verification run.");
  }

  return {
    verificationRunId: row.verification_run_id,
    invalidatedRunCount: typeof row.invalidated_run_count === "number"
      ? row.invalidated_run_count
      : 0,
    findings: Array.isArray(row.findings)
      ? (row.findings as Array<Record<string, unknown>>)
      : [],
  };
}

/**
 * Releases the application lock strictly when `(applicationId, userId, lockToken)`
 * matches the active lock row. Never masks upstream errors and rejects stale tokens.
 */
export async function releaseApplicationAnalysisLock(
  serviceClient: SupabaseClient,
  lock: AnalysisLockHandle,
): Promise<boolean> {
  try {
    const { data, error } = await serviceClient.rpc(
      "release_application_analysis_lock",
      {
        p_application_id: lock.applicationId,
        p_user_id: lock.userId,
        p_lock_token: lock.lockToken,
      },
    );

    if (error) {
      return false;
    }

    return data === true;
  } catch {
    return false;
  }
}
