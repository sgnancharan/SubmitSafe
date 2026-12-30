import { getOptionalEnv, getRequiredEnv } from "./env.ts";

export const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";

export interface GeminiConfig {
  apiKey: string;
  model: string;
}

/**
 * Resolves the configured Gemini model from `GEMINI_MODEL`, falling back to
 * `DEFAULT_GEMINI_MODEL` so individual Edge Functions never hardcode model names.
 */
export function getGeminiModel(): string {
  return getOptionalEnv("GEMINI_MODEL") ?? DEFAULT_GEMINI_MODEL;
}

/**
 * Loads server-side Gemini API configuration for Edge Functions.
 * Never logs or exposes `GEMINI_API_KEY` or model configuration to clients.
 */
export function getGeminiConfig(): GeminiConfig {
  return {
    apiKey: getRequiredEnv("GEMINI_API_KEY"),
    model: getGeminiModel(),
  };
}
