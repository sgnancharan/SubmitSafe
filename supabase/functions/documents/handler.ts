import type { SupabaseClient } from "@supabase/supabase-js";
import {
  acquireApplicationAnalysisLock,
  releaseApplicationAnalysisLock,
  renewApplicationAnalysisLock,
} from "../_shared/analysis_lock.ts";
import {
  type AuthenticatedContext,
  type AuthResult,
  requireAuthenticatedUser,
} from "../_shared/auth.ts";
import { handleCorsPreflight } from "../_shared/cors.ts";
import {
  EXTRACTION_LOCK_LEASE_SECONDS,
  isDocumentProcessingActive,
  type PipelineDeps,
  processOwnedDocument,
  StaleExtractionLockError,
} from "../_shared/extraction_pipeline.ts";
import {
  enforceGeminiRateLimit,
  type RateLimitEnforceFn,
} from "../_shared/rate_limit.ts";
import { errorResponse, jsonResponse } from "../_shared/response.ts";
import {
  createServiceRoleClient,
  getOwnedDocumentForProcessing,
  type OwnedDocumentDetails,
} from "../_shared/service_client.ts";
import {
  deleteStorageObjectIdempotent,
  type StorageDeleteOptions,
  type StorageDeleteStatus,
} from "../_shared/storage.ts";
import { isValidUuid, parseJsonBody } from "../_shared/validation.ts";

export interface DocumentsHandlerDeps extends PipelineDeps {
  authenticateFn?: (req: Request) => Promise<AuthResult>;
  serviceClientFactory?: () => SupabaseClient;
  rateLimitFn?: RateLimitEnforceFn;
  storageDeleteFn?: (
    supabase: SupabaseClient,
    storagePath: string,
    maxAttempts?: number,
    options?: StorageDeleteOptions,
  ) => Promise<StorageDeleteStatus>;
}

type DocumentSubroute =
  | { kind: "classify" }
  | { kind: "extract" }
  | { kind: "replace" }
  | { kind: "delete"; documentId: string };

function resolveDocumentSubroute(pathname: string): DocumentSubroute | null {
  const normalized = pathname.replace(/\/+$/, "");
  if (normalized.endsWith("/documents/classify")) {
    return { kind: "classify" };
  }
  if (normalized.endsWith("/documents/extract")) {
    return { kind: "extract" };
  }
  if (normalized.endsWith("/documents/replace")) {
    return { kind: "replace" };
  }

  const deleteMatch = /\/documents\/([^/]+)$/.exec(normalized);
  if (
    deleteMatch &&
    deleteMatch[1] !== "classify" &&
    deleteMatch[1] !== "extract" &&
    deleteMatch[1] !== "replace"
  ) {
    return { kind: "delete", documentId: deleteMatch[1] };
  }

  return null;
}

type InvalidateAndDeleteResult =
  | {
    ok: true;
    invalidatedRunIds: string[];
    storageCleanupStatus: "deleted" | "already_missing";
  }
  | {
    ok: false;
    reason: "storage_cleanup_failed";
    invalidatedRunIds: string[];
  }
  | {
    ok: false;
    reason: "storage_cleanup_pending";
    invalidatedRunIds: string[];
  }
  | { ok: false; reason: "extraction_in_progress" }
  | { ok: false; reason: "deletion_in_progress" }
  | { ok: false; reason: "analysis_in_progress"; lockExpiresAt: string | null }
  | { ok: false; reason: "analysis_lock_lost" }
  | { ok: false; reason: "lock_lost" };

/**
 * BH-03 canonical lock acquisition order (deadlock-free):
 *   1. Application lock (`application_analysis_locks`)
 *   2. Durable document deletion lock (`begin_document_deletion_fenced`)
 *
 * Prevents DELETE/replace from racing with active `/analyze` or `/revalidate`
 * runs while preserving all BH-01 durable `deleting` state and token fencing.
 */
async function invalidateAndDeleteDocument(
  authContext: AuthenticatedContext,
  doc: OwnedDocumentDetails,
  serviceClient: SupabaseClient,
  storageDeleteFn: (
    supabase: SupabaseClient,
    storagePath: string,
    maxAttempts?: number,
    options?: StorageDeleteOptions,
  ) => Promise<StorageDeleteStatus>,
  fetchFn?: typeof fetch,
): Promise<InvalidateAndDeleteResult> {
  // Step 1: Acquire the application-level analysis lock FIRST.
  const appLockAttempt = await acquireApplicationAnalysisLock(serviceClient, {
    applicationId: doc.application_id,
    userId: authContext.userId,
    leaseSeconds: EXTRACTION_LOCK_LEASE_SECONDS,
  });

  if (!appLockAttempt.acquired) {
    return {
      ok: false,
      reason: "analysis_in_progress",
      lockExpiresAt: appLockAttempt.expiresAt,
    };
  }

  const appLock = appLockAttempt.lock;

  try {
    // Step 2: Atomically transition the document into durable `deleting` state.
    const deletionToken = crypto.randomUUID();
    const { data: claimData, error: claimErr } = await serviceClient.rpc(
      "begin_document_deletion_fenced",
      {
        p_document_id: doc.id,
        p_user_id: authContext.userId,
        p_deletion_token: deletionToken,
        p_lease_seconds: EXTRACTION_LOCK_LEASE_SECONDS,
      },
    );

    if (claimErr) {
      throw new Error("Unable to enter document deletion state.");
    }

    const claimRow = (Array.isArray(claimData) ? claimData[0] : claimData) as
      | { claimed?: unknown; current_status?: unknown }
      | null
      | undefined;

    if (!claimRow || claimRow.claimed !== true) {
      return claimRow?.current_status === "deleting"
        ? { ok: false, reason: "deletion_in_progress" }
        : { ok: false, reason: "extraction_in_progress" };
    }

    const nowIso = new Date().toISOString();
    let invalidatedRunIds: string[] = [];

    // Phase 1: Invalidate active verification runs and reset app status while
    // holding BOTH `appLock` and `deletionToken`.
    try {
      const { data: invalidatedRows, error: invalidateErr } =
        await serviceClient
          .from("verification_runs")
          .update({ is_stale: true, invalidated_at: nowIso })
          .eq("application_id", doc.application_id)
          .eq("user_id", authContext.userId)
          .eq("is_stale", false)
          .select("id");

      if (invalidateErr) {
        throw new Error("Unable to invalidate prior verification runs.");
      }

      invalidatedRunIds = ((invalidatedRows ?? []) as Array<{ id: string }>)
        .map((r) => r.id);

      const { error: appUpdateErr } = await serviceClient
        .from("applications")
        .update({ status: "collecting_documents" })
        .eq("id", doc.application_id)
        .eq("user_id", authContext.userId);

      if (appUpdateErr) {
        throw new Error("Unable to update application status for deletion.");
      }
    } catch (err) {
      await serviceClient.rpc("release_document_deletion_lock_fenced", {
        p_document_id: doc.id,
        p_user_id: authContext.userId,
        p_deletion_token: deletionToken,
      }).then(() => {}, () => {});
      throw err;
    }

    // Phase 2: Verify/renew BOTH locks immediately before Storage DELETE.
    const appRenewBefore = await renewApplicationAnalysisLock(
      serviceClient,
      appLock,
      EXTRACTION_LOCK_LEASE_SECONDS,
    );
    if (!appRenewBefore.valid) {
      return { ok: false, reason: "analysis_lock_lost" };
    }

    const { data: renewedBeforeStorage, error: renewBeforeErr } =
      await serviceClient.rpc("renew_document_deletion_lock", {
        p_document_id: doc.id,
        p_user_id: authContext.userId,
        p_deletion_token: deletionToken,
        p_lease_seconds: EXTRACTION_LOCK_LEASE_SECONDS,
      });

    if (renewBeforeErr) {
      await serviceClient.rpc("release_document_deletion_lock_fenced", {
        p_document_id: doc.id,
        p_user_id: authContext.userId,
        p_deletion_token: deletionToken,
      }).then(() => {}, () => {});
      throw new Error("Unable to renew document deletion lock.");
    }

    if (renewedBeforeStorage !== true) {
      return { ok: false, reason: "lock_lost" };
    }

    const storageStatus = await storageDeleteFn(
      authContext.supabase,
      doc.storage_path,
      3,
      {
        accessToken: authContext.accessToken,
        fetchFn,
        beforeRetry: async () => {
          const { data: renewed, error: renewRetryErr } = await serviceClient
            .rpc("renew_document_deletion_lock", {
              p_document_id: doc.id,
              p_user_id: authContext.userId,
              p_deletion_token: deletionToken,
              p_lease_seconds: EXTRACTION_LOCK_LEASE_SECONDS,
            });
          if (renewRetryErr || renewed !== true) {
            return false;
          }
          const appRenewRetry = await renewApplicationAnalysisLock(
            serviceClient,
            appLock,
            EXTRACTION_LOCK_LEASE_SECONDS,
          );
          return appRenewRetry.valid;
        },
      },
    );

    if (storageStatus === "lock_lost") {
      return { ok: false, reason: "lock_lost" };
    }

    // Phase 3a: Ambiguous outcome (timeout/abort/dropped socket). Keep durable
    // `deleting` status AND `deletionToken` held; `appLock` is released in
    // `finally` because `/analyze` and `/revalidate` permanently refuse
    // `deleting` documents anyway.
    if (storageStatus === "ambiguous") {
      return {
        ok: false,
        reason: "storage_cleanup_pending",
        invalidatedRunIds,
      };
    }

    // Phase 3b: Definitive Storage rejection. Mark extraction_results failed
    // and release only the deletion lease token so retry DELETE works immediately.
    if (storageStatus === "failed") {
      const { data: renewedAfterFail, error: renewFailErr } =
        await serviceClient.rpc("renew_document_deletion_lock", {
          p_document_id: doc.id,
          p_user_id: authContext.userId,
          p_deletion_token: deletionToken,
          p_lease_seconds: EXTRACTION_LOCK_LEASE_SECONDS,
        });

      if (renewFailErr) {
        await serviceClient.rpc("release_document_deletion_lock_fenced", {
          p_document_id: doc.id,
          p_user_id: authContext.userId,
          p_deletion_token: deletionToken,
        }).then(() => {}, () => {});
        throw new Error(
          "Unable to verify deletion lock after Storage failure.",
        );
      }

      if (renewedAfterFail !== true) {
        return { ok: false, reason: "lock_lost" };
      }

      const { error: extractionFailErr } = await serviceClient
        .from("extraction_results")
        .update({ extraction_status: "failed" })
        .eq("document_id", doc.id);

      const { data: released, error: releaseErr } = await serviceClient.rpc(
        "release_document_deletion_lock_fenced",
        {
          p_document_id: doc.id,
          p_user_id: authContext.userId,
          p_deletion_token: deletionToken,
        },
      );

      if (releaseErr) {
        throw new Error(
          "Unable to release deletion lock after Storage failure.",
        );
      }

      if (released !== true) {
        return { ok: false, reason: "lock_lost" };
      }

      if (extractionFailErr) {
        throw new Error(
          "Unable to mark extraction results failed after Storage cleanup.",
        );
      }

      return {
        ok: false,
        reason: "storage_cleanup_failed",
        invalidatedRunIds,
      };
    }

    // Phase 4: Re-verify `appLock` before fenced DB delete.
    const appRenewBeforeDelete = await renewApplicationAnalysisLock(
      serviceClient,
      appLock,
      EXTRACTION_LOCK_LEASE_SECONDS,
    );
    if (!appRenewBeforeDelete.valid) {
      return { ok: false, reason: "analysis_lock_lost" };
    }

    const { data: deletedRows, error: deleteErr } = await serviceClient
      .from("documents")
      .delete()
      .eq("id", doc.id)
      .eq("user_id", authContext.userId)
      .eq("processing_status", "deleting")
      .eq("processing_token", deletionToken)
      .select("id");

    if (deleteErr) {
      const { data: stillOwned, error: stillOwnedErr } = await serviceClient
        .rpc("renew_document_deletion_lock", {
          p_document_id: doc.id,
          p_user_id: authContext.userId,
          p_deletion_token: deletionToken,
          p_lease_seconds: EXTRACTION_LOCK_LEASE_SECONDS,
        });
      if (stillOwnedErr) {
        throw new Error(
          "Unable to delete document record and failed to verify deletion lock.",
        );
      }
      if (stillOwned !== true) {
        return { ok: false, reason: "lock_lost" };
      }

      const { error: extractionFailErr } = await serviceClient
        .from("extraction_results")
        .update({ extraction_status: "failed" })
        .eq("document_id", doc.id);

      const { error: releaseRpcErr } = await serviceClient.rpc(
        "release_document_deletion_lock_fenced",
        {
          p_document_id: doc.id,
          p_user_id: authContext.userId,
          p_deletion_token: deletionToken,
        },
      );

      if (releaseRpcErr) {
        throw new Error(
          "Unable to delete document record and failed to release deletion lock.",
        );
      }
      if (extractionFailErr) {
        throw new Error(
          "Unable to delete document record and failed to mark extraction results failed.",
        );
      }
      throw new Error(
        "Unable to delete document record after Storage cleanup.",
      );
    }

    if (!Array.isArray(deletedRows) || deletedRows.length === 0) {
      return { ok: false, reason: "lock_lost" };
    }

    return {
      ok: true,
      invalidatedRunIds,
      storageCleanupStatus: storageStatus,
    };
  } finally {
    await releaseApplicationAnalysisLock(serviceClient, appLock);
  }
}

/**
 * Handles authenticated `/functions/v1/documents/*` endpoints:
 * - `POST /documents/classify`
 * - `POST /documents/extract`
 * - `POST /documents/replace`
 * - `DELETE /documents/:id`
 */
export async function handleDocumentsRequest(
  req: Request,
  deps: DocumentsHandlerDeps = {},
): Promise<Response> {
  const preflight = handleCorsPreflight(req);
  if (preflight) {
    return preflight;
  }

  const subroute = resolveDocumentSubroute(new URL(req.url).pathname);
  if (!subroute) {
    return errorResponse(
      req,
      "NOT_FOUND",
      "Unsupported documents endpoint.",
      404,
    );
  }

  const expectedMethod = subroute.kind === "delete" ? "DELETE" : "POST";
  if (req.method !== expectedMethod) {
    return errorResponse(
      req,
      "METHOD_NOT_ALLOWED",
      `Method ${req.method} is not allowed. Use ${expectedMethod}.`,
      405,
    );
  }

  const authResult = await (deps.authenticateFn ?? requireAuthenticatedUser)(
    req,
  );
  if (!authResult.ok) {
    return authResult.response;
  }

  let serviceClient: SupabaseClient;
  try {
    serviceClient = (deps.serviceClientFactory ?? createServiceRoleClient)();
  } catch {
    return errorResponse(
      req,
      "SERVER_MISCONFIGURED",
      "Server runtime configuration is incomplete.",
      500,
    );
  }

  const storageDeleteFn = deps.storageDeleteFn ?? deleteStorageObjectIdempotent;

  if (subroute.kind === "delete") {
    if (!isValidUuid(subroute.documentId)) {
      return errorResponse(
        req,
        "INVALID_DOCUMENT_ID",
        "A valid UUID document id is required in the URL path.",
        400,
      );
    }

    let doc: OwnedDocumentDetails;
    try {
      doc = await getOwnedDocumentForProcessing(
        authResult.context,
        subroute.documentId,
      );
    } catch {
      return errorResponse(
        req,
        "NOT_FOUND",
        "Document not found or access denied.",
        404,
      );
    }

    if (isDocumentProcessingActive(doc)) {
      return errorResponse(
        req,
        "EXTRACTION_IN_PROGRESS",
        "Document is currently being processed. Wait for extraction to finish before deleting it.",
        409,
        { retryable: true },
      );
    }

    try {
      const cleanup = await invalidateAndDeleteDocument(
        authResult.context,
        doc,
        serviceClient,
        storageDeleteFn,
        deps.fetchFn,
      );

      if (!cleanup.ok) {
        if (cleanup.reason === "analysis_in_progress") {
          return errorResponse(
            req,
            "ANALYSIS_IN_PROGRESS",
            "An application analysis or revalidation is currently running. Retry deletion after it finishes.",
            409,
            cleanup.lockExpiresAt
              ? { retryable: true, lockExpiresAt: cleanup.lockExpiresAt }
              : { retryable: true },
          );
        }
        if (cleanup.reason === "analysis_lock_lost") {
          return errorResponse(
            req,
            "ANALYSIS_LOCK_LOST",
            "The application lock expired during deletion. Retry deletion shortly.",
            409,
            { retryable: true },
          );
        }
        if (cleanup.reason === "extraction_in_progress") {
          return errorResponse(
            req,
            "EXTRACTION_IN_PROGRESS",
            "Document is currently being processed. Wait for extraction to finish before deleting it.",
            409,
            { retryable: true },
          );
        }
        if (cleanup.reason === "deletion_in_progress") {
          return errorResponse(
            req,
            "DELETION_IN_PROGRESS",
            "Document deletion is already in progress. Retry shortly to confirm cleanup.",
            409,
            { retryable: true },
          );
        }
        if (cleanup.reason === "lock_lost") {
          return errorResponse(
            req,
            "DELETION_LOCK_LOST",
            "Document deletion lease expired and was reclaimed by another deletion attempt. Please retry.",
            409,
            { retryable: true },
          );
        }
        if (cleanup.reason === "storage_cleanup_pending") {
          return errorResponse(
            req,
            "STORAGE_CLEANUP_PENDING",
            "Storage deletion timed out with an ambiguous outcome. The document remains locked in deleting state; retry deletion shortly.",
            503,
            { retryable: true, invalidatedRunIds: cleanup.invalidatedRunIds },
          );
        }
        return errorResponse(
          req,
          "STORAGE_CLEANUP_FAILED",
          "Storage file deletion failed; document remains in deleting state so deletion can be retried safely.",
          503,
          { invalidatedRunIds: cleanup.invalidatedRunIds },
        );
      }

      return jsonResponse(req, {
        deletedDocumentId: doc.id,
        applicationId: doc.application_id,
        invalidatedRunIds: cleanup.invalidatedRunIds,
        storageCleanupStatus: cleanup.storageCleanupStatus,
      });
    } catch {
      return errorResponse(
        req,
        "DELETE_FAILED",
        "Unable to complete document deletion.",
        500,
      );
    }
  }

  const parsedBody = await parseJsonBody<Record<string, unknown>>(req);
  if (!parsedBody.ok) {
    return parsedBody.response;
  }

  if (
    "user_id" in parsedBody.data ||
    "userId" in parsedBody.data ||
    "storagePath" in parsedBody.data ||
    "newStoragePath" in parsedBody.data ||
    "storage_path" in parsedBody.data
  ) {
    return errorResponse(
      req,
      "FORBIDDEN_FIELD",
      "Client-supplied user identifiers or Storage paths are not permitted.",
      400,
    );
  }

  if (subroute.kind === "replace") {
    const { oldDocumentId, newDocumentId } = parsedBody.data;
    if (!isValidUuid(oldDocumentId) || !isValidUuid(newDocumentId)) {
      return errorResponse(
        req,
        "INVALID_DOCUMENT_ID",
        "Valid UUID oldDocumentId and newDocumentId are required.",
        400,
      );
    }
    if (oldDocumentId === newDocumentId) {
      return errorResponse(
        req,
        "INVALID_REPLACEMENT",
        "oldDocumentId and newDocumentId must reference distinct documents.",
        400,
      );
    }

    let oldDoc: OwnedDocumentDetails;
    let newDoc: OwnedDocumentDetails;
    try {
      [oldDoc, newDoc] = await Promise.all([
        getOwnedDocumentForProcessing(authResult.context, oldDocumentId),
        getOwnedDocumentForProcessing(authResult.context, newDocumentId),
      ]);
    } catch {
      return errorResponse(
        req,
        "NOT_FOUND",
        "Replacement or target document not found or access denied.",
        404,
      );
    }

    if (oldDoc.application_id !== newDoc.application_id) {
      return errorResponse(
        req,
        "APPLICATION_MISMATCH",
        "Both documents must belong to the same application.",
        400,
      );
    }

    if (newDoc.processing_status === "deleting") {
      return errorResponse(
        req,
        "DOCUMENT_DELETING",
        "The replacement document is pending deletion and cannot be used.",
        409,
        { retryable: true },
      );
    }

    if (
      isDocumentProcessingActive(oldDoc) || isDocumentProcessingActive(newDoc)
    ) {
      return errorResponse(
        req,
        "EXTRACTION_IN_PROGRESS",
        "A document involved in this replacement is currently being processed. Retry once processing finishes.",
        409,
        { retryable: true },
      );
    }

    try {
      const cleanup = await invalidateAndDeleteDocument(
        authResult.context,
        oldDoc,
        serviceClient,
        storageDeleteFn,
        deps.fetchFn,
      );

      if (!cleanup.ok) {
        if (cleanup.reason === "analysis_in_progress") {
          return errorResponse(
            req,
            "ANALYSIS_IN_PROGRESS",
            "An application analysis or revalidation is currently running. Retry replacement after it finishes.",
            409,
            cleanup.lockExpiresAt
              ? { retryable: true, lockExpiresAt: cleanup.lockExpiresAt }
              : { retryable: true },
          );
        }
        if (cleanup.reason === "analysis_lock_lost") {
          return errorResponse(
            req,
            "ANALYSIS_LOCK_LOST",
            "The application lock expired during replacement. Retry replacement shortly.",
            409,
            { retryable: true },
          );
        }
        if (cleanup.reason === "extraction_in_progress") {
          return errorResponse(
            req,
            "EXTRACTION_IN_PROGRESS",
            "A document involved in this replacement is currently being processed. Retry once processing finishes.",
            409,
            { retryable: true },
          );
        }
        if (cleanup.reason === "deletion_in_progress") {
          return errorResponse(
            req,
            "DELETION_IN_PROGRESS",
            "Old document deletion is already in progress. Retry shortly to finish replacement.",
            409,
            { retryable: true },
          );
        }
        if (cleanup.reason === "lock_lost") {
          return errorResponse(
            req,
            "DELETION_LOCK_LOST",
            "Document replacement lease expired and was reclaimed by another deletion attempt. Please retry.",
            409,
            { retryable: true },
          );
        }
        if (cleanup.reason === "storage_cleanup_pending") {
          return errorResponse(
            req,
            "STORAGE_CLEANUP_PENDING",
            "Old Storage deletion timed out with an ambiguous outcome. The old document remains locked in deleting state; retry deletion shortly.",
            503,
            {
              retryable: true,
              newDocumentId: newDoc.id,
              invalidatedRunIds: cleanup.invalidatedRunIds,
            },
          );
        }
        return errorResponse(
          req,
          "STORAGE_CLEANUP_FAILED",
          "Old Storage file deletion failed; old document remains in deleting state for safe retry while verification runs were invalidated.",
          503,
          {
            newDocumentId: newDoc.id,
            invalidatedRunIds: cleanup.invalidatedRunIds,
          },
        );
      }

      return jsonResponse(req, {
        replacedDocumentId: oldDoc.id,
        newDocumentId: newDoc.id,
        applicationId: newDoc.application_id,
        invalidatedRunIds: cleanup.invalidatedRunIds,
        oldStorageCleanupStatus: cleanup.storageCleanupStatus,
      });
    } catch {
      return errorResponse(
        req,
        "REPLACE_FAILED",
        "Unable to finalize document replacement.",
        500,
      );
    }
  }

  // classify / extract
  const documentId = parsedBody.data.documentId;
  if (!isValidUuid(documentId)) {
    return errorResponse(
      req,
      "INVALID_DOCUMENT_ID",
      "A valid UUID documentId is required.",
      400,
    );
  }

  // Verify ownership and non-deleting status before consuming Gemini quota.
  let targetDoc: OwnedDocumentDetails;
  try {
    targetDoc = await getOwnedDocumentForProcessing(
      authResult.context,
      documentId,
    );
  } catch {
    return errorResponse(
      req,
      "NOT_FOUND",
      "Document not found or access denied.",
      404,
    );
  }

  if (targetDoc.processing_status === "deleting") {
    return errorResponse(
      req,
      "DOCUMENT_DELETING",
      "Document is pending deletion and cannot be classified or extracted.",
      409,
      { retryable: true },
    );
  }

  if (isDocumentProcessingActive(targetDoc)) {
    return errorResponse(
      req,
      "EXTRACTION_IN_PROGRESS",
      "Document extraction is already in progress.",
      409,
    );
  }

  const rateLimited = await (deps.rateLimitFn ?? enforceGeminiRateLimit)(
    req,
    serviceClient,
    authResult.context.userId,
    "gemini_extract",
  );
  if (rateLimited) {
    return rateLimited;
  }

  try {
    const processed = await processOwnedDocument(
      authResult.context,
      documentId,
      { persistExtractionResult: subroute.kind === "extract" },
      serviceClient,
      deps,
    );

    return jsonResponse(req, {
      documentId: processed.document.id,
      applicationId: processed.document.application_id,
      documentType: processed.result.documentType,
      confidence: processed.result.confidence,
      quality: {
        status: processed.result.qualityStatus,
        issues: processed.result.qualityIssues,
      },
      processingStatus: processed.document.processing_status,
      ...(subroute.kind === "extract"
        ? {
          extractionResultId: processed.extractionResultId,
          extractionModel: processed.model,
          extractedFields: processed.result.extractedFields,
        }
        : {}),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "";
    if (
      err instanceof StaleExtractionLockError ||
      message === "STALE_EXTRACTION_LOCK"
    ) {
      return errorResponse(
        req,
        "EXTRACTION_LOCK_LOST",
        "Document processing lease expired and was reclaimed by a newer request. Please retry.",
        409,
        { retryable: true },
      );
    }
    if (message === "DOCUMENT_DELETING") {
      return errorResponse(
        req,
        "DOCUMENT_DELETING",
        "Document is pending deletion and cannot be classified or extracted.",
        409,
        { retryable: true },
      );
    }
    if (message === "EXTRACTION_IN_PROGRESS") {
      return errorResponse(
        req,
        "EXTRACTION_IN_PROGRESS",
        "Document extraction is already in progress.",
        409,
      );
    }
    if (message.includes("not found or not owned")) {
      return errorResponse(
        req,
        "NOT_FOUND",
        "Document not found or access denied.",
        404,
      );
    }
    if (message === "FILE_TOO_LARGE_FOR_EDGE_PROCESSING") {
      return errorResponse(
        req,
        "FILE_TOO_LARGE",
        "Document exceeds the 15 MiB Edge processing limit. Compress or split the file and retry.",
        422,
      );
    }
    if (message === "DOCUMENT_SIGNATURE_MISMATCH") {
      return errorResponse(
        req,
        "UNSUPPORTED_MEDIA_TYPE",
        "Uploaded document content does not match a supported file signature.",
        415,
      );
    }
    if (message === "UNSUPPORTED_DOCUMENT_MIME_TYPE") {
      return errorResponse(
        req,
        "UNSUPPORTED_MEDIA_TYPE",
        "Document MIME type is not supported for extraction.",
        422,
      );
    }

    return errorResponse(
      req,
      "EXTRACTION_FAILED",
      "Unable to process document right now. Please try again.",
      502,
    );
  }
}
