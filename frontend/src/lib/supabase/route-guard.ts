import { sanitizeNextPath } from "./auth-helpers";

export interface RouteGuardInput {
  pathname: string;
  search: string;
  isAuthenticated: boolean;
}

const AUTH_ENTRY_PATHS = new Set(["/login", "/signup", "/verify-email"]);

function isProtectedPath(pathname: string): boolean {
  return pathname === "/dashboard" || pathname.startsWith("/dashboard/");
}

/**
 * Computes redirect targets for protected and auth-entry routes.
 * Returns null when the request may proceed as-is.
 */
export function evaluateAuthRouteGuard(input: RouteGuardInput): string | null {
  const { pathname, search, isAuthenticated } = input;

  if (isProtectedPath(pathname) && !isAuthenticated) {
    const returnTarget = sanitizeNextPath(`${pathname}${search}`, "/dashboard");
    const loginUrl = new URL("/login", "http://localhost");
    loginUrl.searchParams.set("next", returnTarget);
    return `${loginUrl.pathname}${loginUrl.search}`;
  }

  if (AUTH_ENTRY_PATHS.has(pathname) && isAuthenticated) {
    const params = new URLSearchParams(search);
    return sanitizeNextPath(params.get("next"), "/dashboard");
  }

  return null;
}
