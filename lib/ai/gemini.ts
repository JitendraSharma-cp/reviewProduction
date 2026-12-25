import { loadOnly } from "@/lib/env";
import type { Analyzer } from "./analysis";
import { createAnalyzer } from "./analyzer";

export { parseModelJson } from "./analyzer";

export interface GeminiOptions {
  apiKey?: string;
  model?: string;
  fallbackModel?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

/** Gemini with the key and model names from the environment unless given. Kept for the platform's environment-based fallback. */
export function createGeminiAnalyzer(options: GeminiOptions = {}): Analyzer {
  const env = loadOnly(["GEMINI_API_KEY", "GEMINI_MODEL", "GEMINI_FALLBACK_MODEL"]);
  return createAnalyzer({
    provider: "gemini",
    apiKey: options.apiKey ?? env.GEMINI_API_KEY,
    model: options.model ?? env.GEMINI_MODEL,
    fallbackModel: options.fallbackModel ?? env.GEMINI_FALLBACK_MODEL,
    fetchImpl: options.fetchImpl,
    timeoutMs: options.timeoutMs,
  });
}
