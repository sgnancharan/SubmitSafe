import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { evaluateAuthRouteGuard } from "./route-guard";

describe("evaluateAuthRouteGuard", () => {
  it("redirects unauthenticated users on /dashboard to /login preserving safe return path", () => {
    assert.equal(
      evaluateAuthRouteGuard({
        pathname: "/dashboard",
        search: "",
        isAuthenticated: false,
      }),
      "/login?next=%2Fdashboard",
    );

    assert.equal(
      evaluateAuthRouteGuard({
        pathname: "/dashboard/applications",
        search: "?filter=ready",
        isAuthenticated: false,
      }),
      "/login?next=%2Fdashboard%2Fapplications%3Ffilter%3Dready",
    );
  });

  it("allows authenticated users on /dashboard", () => {
    assert.equal(
      evaluateAuthRouteGuard({
        pathname: "/dashboard",
        search: "",
        isAuthenticated: true,
      }),
      null,
    );
  });

  it("redirects authenticated users on /login, /signup, and /verify-email to safe next or /dashboard", () => {
    assert.equal(
      evaluateAuthRouteGuard({
        pathname: "/login",
        search: "",
        isAuthenticated: true,
      }),
      "/dashboard",
    );

    assert.equal(
      evaluateAuthRouteGuard({
        pathname: "/signup",
        search: "?next=%2Fdashboard",
        isAuthenticated: true,
      }),
      "/dashboard",
    );

    assert.equal(
      evaluateAuthRouteGuard({
        pathname: "/login",
        search: "?next=//evil.example",
        isAuthenticated: true,
      }),
      "/dashboard",
    );

    assert.equal(
      evaluateAuthRouteGuard({
        pathname: "/verify-email",
        search: "",
        isAuthenticated: true,
      }),
      "/dashboard",
    );
  });

  it("allows unauthenticated users on /login, /signup, and /", () => {
    assert.equal(
      evaluateAuthRouteGuard({
        pathname: "/login",
        search: "",
        isAuthenticated: false,
      }),
      null,
    );
    assert.equal(
      evaluateAuthRouteGuard({
        pathname: "/signup",
        search: "",
        isAuthenticated: false,
      }),
      null,
    );
    assert.equal(
      evaluateAuthRouteGuard({
        pathname: "/",
        search: "",
        isAuthenticated: false,
      }),
      null,
    );
  });
});
