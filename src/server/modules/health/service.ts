import { ConfigError, getEnv } from "@/server/config/env";
import { getDb } from "@/server/db/client";
import { mapDbError } from "@/server/db/errors";

export type CheckStatus = "ok" | "degraded" | "fail";
export interface CheckResult {
  status: CheckStatus;
  latencyMs?: number;
  message?: string;
}
export interface Readiness {
  status: CheckStatus;
  appEnv: string;
  checks: Record<string, CheckResult>;
}

export type ReadinessCheck = () => Promise<CheckResult>;

export const APP_VERSION = process.env.npm_package_version ?? "0.1.0";

async function withTimeout<T>(p: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      p,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export const checkConfig: ReadinessCheck = async () => {
  try {
    getEnv();
    return { status: "ok" };
  } catch (e) {
    if (e instanceof ConfigError) return { status: "fail", message: e.issues.join("; ") };
    return { status: "fail", message: "Configuration could not be loaded" };
  }
};

export const checkDatabase: ReadinessCheck = async () => {
  const started = Date.now();
  try {
    await withTimeout(getDb().$queryRaw`SELECT 1`, 3_000, "database check");
    return { status: "ok", latencyMs: Date.now() - started };
  } catch (e) {
    const mapped = mapDbError(e);
    return {
      status: "fail",
      latencyMs: Date.now() - started,
      message:
        mapped?.message ??
        (e instanceof Error && /timed out/.test(e.message) ? e.message : "Database check failed"),
    };
  }
};

/** Additional checks (storage, AI configuration) are registered by later modules. */
const extraChecks = new Map<string, ReadinessCheck>();
export function registerReadinessCheck(name: string, check: ReadinessCheck): void {
  extraChecks.set(name, check);
}

export async function getReadiness(
  checks: Record<string, ReadinessCheck> = { config: checkConfig, database: checkDatabase },
): Promise<Readiness> {
  const config = checks.config ? await checks.config() : { status: "ok" as const };
  const results: Record<string, CheckResult> = { config };
  // Without valid config, dependent checks would only produce noise.
  if (config.status !== "fail") {
    const rest = { ...checks, ...Object.fromEntries(extraChecks) };
    delete rest.config;
    const entries = await Promise.all(
      Object.entries(rest).map(async ([name, check]) => {
        try {
          return [name, await check()] as const;
        } catch {
          return [name, { status: "fail", message: "check threw" } satisfies CheckResult] as const;
        }
      }),
    );
    for (const [name, result] of entries) results[name] = result;
  }
  const statuses = Object.values(results).map((r) => r.status);
  const status: CheckStatus = statuses.includes("fail")
    ? "fail"
    : statuses.includes("degraded")
      ? "degraded"
      : "ok";
  return { status, appEnv: process.env.APP_ENV ?? "local", checks: results };
}
