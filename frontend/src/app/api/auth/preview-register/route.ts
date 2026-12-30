import { NextRequest, NextResponse } from "next/server";

const MAX_BODY_BYTES = 8_192;

export const runtime = "nodejs";

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/+$/, "");
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\\/+$/, "");
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!supabaseUrl || !anonKey) {
    return NextResponse.json(
      { error: { code: "SERVER_CONFIGURATION_ERROR", message: "Registration is temporarily unavailable." } },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }

  const contentLength = Number(request.headers.get("content-length") ?? 0);
  if (contentLength > MAX_BODY_BYTES) {
    return NextResponse.json(
      { error: { code: "PAYLOAD_TOO_LARGE", message: "Request body is too large." } },
      { status: 413, headers: { "Cache-Control": "no-store" } },
    );
  }

  let body: string;
  try {
    body = await request.text();
  } catch {
    return NextResponse.json(
      { error: { code: "INVALID_REQUEST", message: "Unable to read registration request." } },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }

  if (new TextEncoder().encode(body).byteLength > MAX_BODY_BYTES) {
    return NextResponse.json(
      { error: { code: "PAYLOAD_TOO_LARGE", message: "Request body is too large." } },
      { status: 413, headers: { "Cache-Control": "no-store" } },
    );
  }

  try {
    const upstream = await fetch(`${supabaseUrl}/functions/v1/preview-register`, {
      method: "POST",
      headers: {
        apikey: anonKey,
        "Content-Type": "application/json",
      },
      body,
      cache: "no-store",
    });

    const responseBody = await upstream.text();
    return new NextResponse(responseBody, {
      status: upstream.status,
      headers: {
        "Content-Type": upstream.headers.get("Content-Type") ?? "application/json",
        "Cache-Control": "no-store",
      },
    });
  } catch {
    return NextResponse.json(
      { error: { code: "UPSTREAM_UNAVAILABLE", message: "Unable to reach registration service. Please try again." } },
      { status: 502, headers: { "Cache-Control": "no-store" } },
    );
  }
}
