"use client";

import { createClient } from "@/lib/supabase/client";
import {
  buildPrivateStoragePath,
  validateDocumentFileForUpload,
} from "./document-helpers";

export interface UploadedDocumentRow {
  id: string;
  application_id: string;
  original_filename: string;
  storage_path: string;
  mime_type: string;
  file_size: number;
  document_type: string;
  processing_status: string;
  uploaded_at: string;
}

export type UploadStageCallback = (
  stage: "validating" | "uploading_storage" | "saving_metadata",
) => void;

/**
 * Uploads a document directly to the private `application-documents` Storage bucket
 * under `{userId}/{applicationId}/{filename}` using the authenticated RLS session,
 * then inserts the metadata row into `public.documents`.
 * Performs best-effort Storage cleanup if metadata insertion fails.
 */
export async function uploadDocumentDirectToStorage(params: {
  applicationId: string;
  file: File;
  onStageChange?: UploadStageCallback;
}): Promise<UploadedDocumentRow> {
  params.onStageChange?.("validating");

  const validation = validateDocumentFileForUpload({
    name: params.file.name,
    type: params.file.type,
    size: params.file.size,
  });

  if (!validation.valid) {
    throw new Error(validation.error ?? "Invalid document file.");
  }

  const supabase = createClient();
  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();

  if (userError || !user) {
    throw new Error("Your session expired. Sign in again to upload documents.");
  }

  const uniquePrefix = typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID().slice(0, 8)
    : String(Date.now());
  const storagePath = buildPrivateStoragePath(
    user.id,
    params.applicationId,
    params.file.name,
    uniquePrefix,
  );

  params.onStageChange?.("uploading_storage");
  const { error: uploadError } = await supabase.storage
    .from("application-documents")
    .upload(storagePath, params.file, {
      contentType: params.file.type,
      upsert: false,
    });

  if (uploadError) {
    throw new Error(
      "Unable to upload file to private storage. Check file format/size and try again.",
    );
  }

  params.onStageChange?.("saving_metadata");
  const { data: docRow, error: insertError } = await supabase
    .from("documents")
    .insert({
      application_id: params.applicationId,
      original_filename: params.file.name.slice(0, 255),
      storage_path: storagePath,
      mime_type: params.file.type.trim().toLowerCase(),
      file_size: params.file.size,
      document_type: "unknown",
      processing_status: "uploaded",
    })
    .select(
      "id, application_id, original_filename, storage_path, mime_type, file_size, document_type, processing_status, uploaded_at",
    )
    .single();

  if (insertError || !docRow) {
    // Best-effort cleanup so failed DB insert does not leave an orphaned file.
    await supabase.storage
      .from("application-documents")
      .remove([storagePath])
      .catch(() => {});
    throw new Error("File uploaded, but saving document metadata failed.");
  }

  return docRow as UploadedDocumentRow;
}
