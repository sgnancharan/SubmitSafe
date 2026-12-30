import type { NextConfig } from "next";

function resolveConfiguredSupabaseOrigin(): string | null {
  const raw = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  if (!raw) {
    return null;
  }
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return parsed.origin;
    }
    return null;
  } catch {
    return null;
  }
}

function buildReportOnlyCsp(): string {
  const supabaseOrigin = resolveConfiguredSupabaseOrigin();
  const connectSources = ["'self'"];
  const imgSources = ["'self'", "data:", "blob:"];
  const frameSources = ["'self'", "blob:"];

  if (supabaseOrigin) {
    connectSources.push(supabaseOrigin);
    imgSources.push(supabaseOrigin);
    frameSources.push(supabaseOrigin);
    try {
      const parsed = new URL(supabaseOrigin);
      const wsProto = parsed.protocol === "https:" ? "wss:" : "ws:";
      connectSources.push(`${wsProto}//${parsed.host}`);
    } catch {
      // Ignore malformed origin defensively
    }
  }

  // Report-Only CSP (SEC-002): intentionally excludes 'unsafe-eval' and wildcards.
  // Next.js App Router requires per-request nonces before removing 'unsafe-inline'
  // from script-src/style-src. Promote to enforced Content-Security-Policy only
  // after verifying live Supabase Auth, Storage signed previews, and Edge Functions.
  return [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline'",
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self' data:",
    `img-src ${imgSources.join(" ")}`,
    `frame-src ${frameSources.join(" ")}`,
    `connect-src ${connectSources.join(" ")}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
}

const SECURITY_HEADERS = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "X-Frame-Options", value: "DENY" },
  {
    key: "Permissions-Policy",
    value:
      "camera=(), microphone=(), geolocation=(), browsing-topics=(), payment=(), usb=()",
  },
  {
    key: "Content-Security-Policy-Report-Only",
    value: buildReportOnlyCsp(),
  },
];

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: SECURITY_HEADERS,
      },
    ];
  },
};

export default nextConfig;
