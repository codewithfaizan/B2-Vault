import "server-only";
import type { Env } from "@/server/config/env";
import { GeminiProvider } from "./gemini";
import { MockProvider } from "./mock";
import { resolveAiConfig } from "./policy";
import type { AiProvider } from "./types";

let override: AiProvider | undefined;
let cached: { key: string; provider: AiProvider } | undefined;

/** Returns the configured provider, or null when AI is not enabled. Never falls back. */
export function getAiProvider(env: Env): AiProvider | null {
  if (override) return override;
  const cfg = resolveAiConfig(env);
  if (cfg.status !== "enabled") return null;
  const key = `${cfg.provider}:${cfg.model}:${env.MOCK_AI_SCENARIO}:${env.GEMINI_API_KEY ? "k" : ""}`;
  if (cached?.key === key) return cached.provider;
  const provider =
    cfg.provider === "gemini"
      ? new GeminiProvider(env.GEMINI_API_KEY!, cfg.model!)
      : new MockProvider(env.MOCK_AI_SCENARIO);
  cached = { key, provider };
  return provider;
}

export function setAiProviderForTesting(p: AiProvider | undefined): void {
  override = p;
  cached = undefined;
}
