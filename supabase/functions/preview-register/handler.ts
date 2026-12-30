import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@^2";

const PREVIEW_HOST_PATTERN = /^submitsafe-[a-z0-9-]+\.vercel\.app$/i;

function corsHeaders(req: Request): Headers {
  const origin = req.headers.get("Origin") ?? "";
  let allowed = false;
  try {
    const parsed = new URL(origin);
    allowed = (parsed.protocol === "https:" && PREVIEW_HOST_PATTERN.test(parsed.hostname)) ||
      origin === "http://localhost:3000" ||
      origin === "http://127.0.0.1:3000";
  } catch {
    allowed = false;
  }
  const headers = new Headers({
    "Access-Control-Allow-Headers": "authorization, apikey, x-client-info, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  if (allowed) headers.set("Access-Control-Allow-Origin", origin);
  return headers;
}

function respond(req: Request, payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), { status, headers: corsHeaders(req) });
}

export async function handlePreviewRegister(req: Request): Promise<Response> {
  const headers = corsHeaders(req);
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers });
  if (req.method !== "POST") {
    return respond(req, { error: { code: "METHOD_NOT_ALLOWED", message: "Use POST." } }, 405);
  }
  if (!headers.has("Access-Control-Allow-Origin")) {
    return respond(req, { error: { code: "ORIGIN_NOT_ALLOWED", message: "This registration shortcut is available only on SUBMITSAFE Preview." } }, 403);
  }

  const expectedCode = Deno.env.get("PREVIEW_REGISTRATION_CODE")?.trim();
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")?.trim();
  const supabaseUrl = Deno.env.get("SUPABASE_URL")?.trim();
  if (!expectedCode || !serviceKey || !supabaseUrl) {
    return respond(req, { error: { code: "SERVER_MISCONFIGURED", message: "Preview registration is not configured." } }, 503);
  }

  let body: Record<string, unknown>;
  try {
    const raw: unknown = await req.json();
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("invalid");
    body = raw as Record<string, unknown>;
  } catch {
    return respond(req, { error: { code: "INVALID_BODY", message: "A valid JSON body is required." } }, 400);
  }

  const { code, email, password, fullName } = body;
  if (typeof code !== "string" || code !== expectedCode) {
    return respond(req, { error: { code: "INVALID_REGISTRATION_CODE", message: "The registration code is incorrect." } }, 400);
  }
  if (
    typeof email !== "string" ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) ||
    typeof password !== "string" ||
    password.length < 8 ||
    typeof fullName !== "string" ||
    fullName.trim().length < 2 ||
    fullName.trim().length > 100
  ) {
    return respond(req, { error: { code: "INVALID_REGISTRATION_DETAILS", message: "Enter a valid name, email, and password (at least 8 characters)." } }, 400);
  }

  const admin = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const { data, error } = await admin.auth.admin.createUser({
    email: email.trim().toLowerCase(),
    password,
    email_confirm: true,
    user_metadata: { full_name: fullName.trim() },
  });
  if (error || !data.user) {
    const duplicate = /already|registered|exists/i.test(error?.message ?? "");
    return respond(req, {
      error: {
        code: duplicate ? "ACCOUNT_ALREADY_EXISTS" : "REGISTRATION_FAILED",
        message: duplicate ? "An account with this email already exists. Please sign in instead." : "Unable to create the account. Please try again.",
      },
    }, duplicate ? 409 : 400);
  }
  return respond(req, { ok: true });
}
