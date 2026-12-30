import {
  DEFAULT_GEMINI_MODEL,
  getGeminiConfig,
  getGeminiModel,
} from "./gemini.ts";

function assert(condition: boolean, message: string): asserts condition {
  if (!condition) {
    throw new Error(message);
  }
}

Deno.test("getGeminiModel defaults to gemini-3.5-flash-lite when GEMINI_MODEL is unset", () => {
  const prevModel = Deno.env.get("GEMINI_MODEL");
  Deno.env.delete("GEMINI_MODEL");

  try {
    assert(
      getGeminiModel() === DEFAULT_GEMINI_MODEL &&
        DEFAULT_GEMINI_MODEL === "gemini-3.5-flash-lite",
      "Expected default model gemini-3.5-flash-lite",
    );
  } finally {
    if (prevModel === undefined) Deno.env.delete("GEMINI_MODEL");
    else Deno.env.set("GEMINI_MODEL", prevModel);
  }
});

Deno.test("getGeminiModel respects GEMINI_MODEL override", () => {
  const prevModel = Deno.env.get("GEMINI_MODEL");
  Deno.env.set("GEMINI_MODEL", "gemini-3.5-pro");

  try {
    assert(
      getGeminiModel() === "gemini-3.5-pro",
      "Expected configured GEMINI_MODEL override",
    );
  } finally {
    if (prevModel === undefined) Deno.env.delete("GEMINI_MODEL");
    else Deno.env.set("GEMINI_MODEL", prevModel);
  }
});

Deno.test("getGeminiConfig requires GEMINI_API_KEY and returns resolved model", () => {
  const prevKey = Deno.env.get("GEMINI_API_KEY");
  const prevModel = Deno.env.get("GEMINI_MODEL");
  Deno.env.set("GEMINI_API_KEY", "test-only-placeholder");
  Deno.env.delete("GEMINI_MODEL");

  try {
    const cfg = getGeminiConfig();
    assert(cfg.apiKey === "test-only-placeholder", "Expected GEMINI_API_KEY");
    assert(
      cfg.model === "gemini-3.5-flash-lite",
      "Expected default Gemini model",
    );
  } finally {
    if (prevKey === undefined) Deno.env.delete("GEMINI_API_KEY");
    else Deno.env.set("GEMINI_API_KEY", prevKey);
    if (prevModel === undefined) Deno.env.delete("GEMINI_MODEL");
    else Deno.env.set("GEMINI_MODEL", prevModel);
  }
});
