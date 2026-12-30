import { handleHealthRequest, type HealthResponse } from "./handler.ts";

function assert(condition: boolean, message: string): void {
  if (!condition) {
    throw new Error(message);
  }
}

Deno.test("health handler responds 204 to OPTIONS preflight", () => {
  const req = new Request("http://localhost/functions/v1/health", {
    method: "OPTIONS",
  });
  const res = handleHealthRequest(req);

  assert(res.status === 204, `Expected 204, got ${res.status}`);
  assert(
    res.headers.get("Access-Control-Allow-Origin") === "*",
    "Expected public CORS allow-origin header",
  );
});

Deno.test("health handler responds 200 JSON to GET without exposing internal config", async () => {
  const req = new Request("http://localhost/functions/v1/health", {
    method: "GET",
  });
  const res = handleHealthRequest(req);

  assert(res.status === 200, `Expected 200, got ${res.status}`);
  assert(
    res.headers.get("Cache-Control") === "no-store",
    "Expected Cache-Control: no-store",
  );

  const body = (await res.json()) as HealthResponse & Record<string, unknown>;
  assert(body.status === "ok", "Expected status 'ok'");
  assert(
    body.service === "submitsafe-edge",
    "Expected service 'submitsafe-edge'",
  );
  assert(body.function === "health", "Expected function 'health'");
  assert(body.version === "0.1.0", "Expected version '0.1.0'");
  assert(typeof body.timestamp === "string", "Expected ISO timestamp string");
  assert(!("config" in body), "Health response must not expose config flags");
  assert(
    !("runtime" in body),
    "Health response must not disclose runtime versions",
  );
});

Deno.test("health handler responds 405 to unsupported methods", async () => {
  const req = new Request("http://localhost/functions/v1/health", {
    method: "POST",
    body: JSON.stringify({}),
  });
  const res = handleHealthRequest(req);

  assert(res.status === 405, `Expected 405, got ${res.status}`);
  const body = await res.json();
  assert(
    body.error?.code === "METHOD_NOT_ALLOWED",
    "Expected METHOD_NOT_ALLOWED error code",
  );
});
