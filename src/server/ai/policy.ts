import type { Env } from "@/server/config/env";

/**
 * Models eligible for the Gemini Developer API free tier, verified against
 * https://ai.google.dev/gemini-api/docs/pricing on 2026-11-28 ("Free of charge" free tier).
 * This list is reviewed manually on purpose: a model is never used unless it is listed here,
 * so the app cannot drift onto a paid-only model. See docs/adr/0002-gemini-free-tier-only.md.
 */
export const FREE_TIER_MODELS = [
  "gemini-3.8-flash",
  "gemini-3.6-flash",
  "gemini-3.5-flash-lite",
  "gemini-3.1-flash-lite",
  "gemini-2.5-flash-lite",
] as const;

export const DEFAULT_MODEL = "gemini-3.8-flash";

export type AiConfigStatus = "enabled" | "disabled" | "not_configured" | "policy_violation";

export interface AiConfig {
  status: AiConfigStatus;
  provider: "gemini" | "mock" | null;
  model: string | null;
  /** Human-readable reason when not enabled. Never contains secret values. */
  reason: string | null;
}

/**
 * Resolves the effective AI configuration. AI misconfiguration disables AI features
 * (with a reason) instead of crashing the app: every non-AI feature keeps working.
 */
export function resolveAiConfig(env: Env): AiConfig {
  if (env.AI_PROVIDER === "disabled") {
    return {
      status: "disabled",
      provider: null,
      model: null,
      reason: "AI features are turned off (AI_PROVIDER=disabled)",
    };
  }
  if (env.AI_BILLING_MODE !== "free_only") {
    return {
      status: "policy_violation",
      provider: null,
      model: null,
      reason: "AI_BILLING_MODE must be free_only. Paid usage is not supported by this app.",
    };
  }
  if (env.AI_PROVIDER === "mock") {
    return { status: "enabled", provider: "mock", model: "mock-model", reason: null };
  }
  const model = env.GEMINI_MODEL;
  if (!(FREE_TIER_MODELS as readonly string[]).includes(model)) {
    return {
      status: "policy_violation",
      provider: "gemini",
      model,
      reason: `GEMINI_MODEL "${model}" is not on the free-tier allowlist (${FREE_TIER_MODELS.join(", ")})`,
    };
  }
  if (!env.GEMINI_API_KEY) {
    return {
      status: "not_configured",
      provider: "gemini",
      model,
      reason: "GEMINI_API_KEY is not set. Add it to .env.local (never to source files).",
    };
  }
  return { status: "enabled", provider: "gemini", model, reason: null };
}
