/**
 * Registers readiness checks contributed by infrastructure modules.
 * Imported by the readiness route so the health module itself stays dependency-free.
 */
import { resolveAiConfig } from "@/server/ai/policy";
import { getEnv } from "@/server/config/env";
import { getStorage } from "@/server/storage";
import { registerReadinessCheck } from "./service";

registerReadinessCheck("storage", async () => {
  const started = Date.now();
  try {
    await getStorage().healthCheck();
    return { status: "ok", latencyMs: Date.now() - started };
  } catch (e) {
    return {
      status: "fail",
      latencyMs: Date.now() - started,
      message: e instanceof Error ? e.message : "Storage check failed",
    };
  }
});

// AI configuration only — never calls the provider, so health checks cannot consume quota.
registerReadinessCheck("ai", async () => {
  const cfg = resolveAiConfig(getEnv());
  if (cfg.status === "enabled") return { status: "ok", message: `${cfg.provider} (${cfg.model})` };
  if (cfg.status === "disabled") return { status: "ok", message: "AI disabled" };
  return { status: "degraded", message: cfg.reason ?? cfg.status };
});
