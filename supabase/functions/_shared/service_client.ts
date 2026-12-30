import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { AuthenticatedContext } from "./auth.ts";
import { getRequiredEnv } from "./env.ts";

/**
 * Creates a server-only Supabase service-role client inside Edge Functions.
 *
 * SECURITY REQUIREMENTS:
 * 1. NEVER expose or import this module from frontend code.
 * 2. ALWAYS call `requireAuthenticatedUser(req)` first and verify resource
 *    ownership (`assertOwnedApplication` / `assertOwnedDocument`) using the
 *    caller's RLS-scoped `authContext.supabase` client before performing writes.
 * 3. Restrict writes to server-owned AI pipeline tables (`extraction_results`,
 *    `verification_runs`, `verification_findings`) and derived statuses.
 */
export function createServiceRoleClient(): SupabaseClient {
  const supabaseUrl = getRequiredEnv("SUPABASE_URL");
  const serviceRoleKey = getRequiredEnv("SUPABASE_SERVICE_ROLE_KEY");

  return createClient(supabaseUrl, serviceRoleKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}

/**
 * Verifies via the caller's RLS-scoped client that `applicationId` exists and
 * belongs to the authenticated user (`authContext.userId`).
 */
export async function assertOwnedApplication(
  authContext: AuthenticatedContext,
  applicationId: string,
): Promise<{ id: string; application_type_id: string }> {
  const { data, error } = await authContext.supabase
    .from("applications")
    .select("id, application_type_id")
    .eq("id", applicationId)
    .eq("user_id", authContext.userId)
    .maybeSingle();

  if (error || !data) {
    throw new Error(
      "Application not found or not owned by authenticated user.",
    );
  }

  return data as { id: string; application_type_id: string };
}

/**
 * Verifies via the caller's RLS-scoped client that `documentId` exists and
 * belongs to the authenticated user (`authContext.userId`).
 */
export async function assertOwnedDocument(
  authContext: AuthenticatedContext,
  documentId: string,
): Promise<{ id: string; application_id: string; storage_path: string }> {
  const { data, error } = await authContext.supabase
    .from("documents")
    .select("id, application_id, storage_path")
    .eq("id", documentId)
    .eq("user_id", authContext.userId)
    .maybeSingle();

  if (error || !data) {
    throw new Error("Document not found or not owned by authenticated user.");
  }

  return data as { id: string; application_id: string; storage_path: string };
}

export interface OwnedDocumentDetails {
  id: string;
  application_id: string;
  user_id: string;
  original_filename: string;
  storage_path: string;
  mime_type: string;
  file_size: number;
  document_type: string;
  processing_status: string;
  processing_started_at?: string | null;
}

/**
 * Fetches full document metadata strictly for the verified owner using their
 * RLS-scoped client before any privileged Storage or AI processing occurs.
 */
export async function getOwnedDocumentForProcessing(
  authContext: AuthenticatedContext,
  documentId: string,
): Promise<OwnedDocumentDetails> {
  const { data, error } = await authContext.supabase
    .from("documents")
    .select(
      "id, application_id, user_id, original_filename, storage_path, mime_type, file_size, document_type, processing_status, processing_started_at",
    )
    .eq("id", documentId)
    .eq("user_id", authContext.userId)
    .maybeSingle();

  if (error || !data) {
    throw new Error("Document not found or not owned by authenticated user.");
  }

  return data as OwnedDocumentDetails;
}
