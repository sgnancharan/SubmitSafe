import type { SupabaseClient } from "@supabase/supabase-js";
import {
  type AuthenticatedContext,
  type AuthResult,
  requireAuthenticatedUser,
} from "../_shared/auth.ts";
import { handleCorsPreflight } from "../_shared/cors.ts";
import {
  isDocumentProcessingActive,
  type PipelineDeps,
  processOwnedDocument,
  StaleExtractionLockError,
} from "../_shared/extraction_pipeline.ts";
import { errorResponse, jsonResponse } from "../_shared/response.ts";
import {
  createServiceRoleClient,
  getOwnedDocumentForProcessing,
  type OwnedDocumentDetails,
} from "../_shared/service_client.ts";
import {
  deleteStorageObjectIdempotent,
  type StorageDeleteStatus,
} from "../_shared/storage.ts";
import { isValidUuid, parseJsonBody } from "../_shared/validation.ts";

export interface DocumentsHandlerDeps extends PipelineDeps {
  authenticateFn?: (req: Request) => Promise<AuthResult>;
  serviceClientFactory?: () => SupabaseClient;
  storageDeleteFn?: (
    supabase: SupabaseClient,
    storagePath: string,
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

/**
 * Invalidates prior verification runs for `applicationId` (preserving history)
 * and idempotently removes the target document's Storage object before deleting
 * the database row. If Storage cleanup fails, the database row is preserved and
 * existing extractions are marked failed so they are never reused.
 */
async function invalidateAndDeleteDocument(
  authContext: AuthenticatedContext,
  doc: OwnedDocumentDetails,
  serviceClient: SupabaseClient,
  storageDeleteFn: (
    supabase: SupabaseClient,
    storagePath: string,
  ) => Promise<StorageDeleteStatus>,
): Promise<
  | {
    ok: true;
    invalidatedRunIds: string[];
    storageCleanupStatus: "deleted" | "already_missing";
  }
  | { ok: false; invalidatedRunIds: string[] }
> {
  const nowIso = new Date().toISOString();

  const { data: invalidatedRows } = await serviceClient
    .from("verification_runs")
    .update({ is_stale: true, invalidated_at: nowIso })
    .eq("application_id", doc.application_id)
    .eq("user_id", authContext.userId)
    .eq("is_stale", false)
    .select("id");

  const invalidatedRunIds = ((invalidatedRows ?? []) as Array<{ id: string }>)
    .map((r) => r.id);

  await serviceClient
    .from("applications")
    .update({ status: "collecting_documents" })
    .eq("id", doc.application_id)
    .eq("user_id", authContext.userId);

  const storageStatus = await storageDeleteFn(
    authContext.supabase,
    doc.storage_path,
  );

  if (storageStatus === "failed") {
    await serviceClient
      .from("documents")
      .update({ processing_status: "failed" })
      .eq("id", doc.id)
      .eq("user_id", authContext.userId);

    await serviceClient
      .from("extraction_results")
      .update({ extraction_status: "failed" })
      .eq("document_id", doc.id);

    return { ok: false, invalidatedRunIds };
  }

  const { error: deleteErr } = await authContext.supabase
    .from("documents")
    .delete()
    .eq("id", doc.id)
    .eq("user_id", authContext.userId);

  if (deleteErr) {
    throw new Error("Unable to delete document record after Storage cleanup.");
  }

  return {
    ok: true,
    invalidatedRunIds,
    storageCleanupStatus: storageStatus,
  };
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
      );

      if (!cleanup.ok) {
        return errorResponse(
          req,
          "STORAGE_CLEANUP_FAILED",
          "Storage file deletion failed; database record preserved so deletion can be retried safely.",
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
      );

      if (!cleanup.ok) {
        return errorResponse(
          req,
          "STORAGE_CLEANUP_FAILED",
          "Old Storage file deletion failed; old document record preserved for safe retry while verification runs were invalidated.",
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
