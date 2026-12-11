import { z } from "zod";

/**
 * Environment configuration, validated with Zod.
 *
 * Hard failures (throw ConfigError): anything that would make the app unsafe or unable
 * to serve requests — database URL, storage driver, preview/production safety rules.
 *
 * AI misconfiguration never crashes the app: it is resolved separately into an
 * "AI unavailable" state (see server/ai/policy.ts) so non-AI features keep working.
 */

const intFromEnv = (def: number, min: number, max: number) =>
  z.coerce.number().int().min(min).max(max).default(def);

const csvList = z
  .string()
  .default("")
  .transform((s) =>
    s
      .split(",")
      .map((x) => x.trim().toLowerCase())
      .filter(Boolean),
  );

const optionalString = z
  .string()
  .optional()
  .transform((v) => (v && v.trim().length > 0 ? v.trim() : undefined));

export const MOCK_AI_SCENARIOS = [
  "normal",
  "quota_exhausted",
  "rate_limited",
  "invalid_key",
  "unavailable",
  "timeout",
  "malformed_json",
  "invalid_response",
] as const;

const postgresUrl = z
  .string({ error: "DATABASE_URL is required" })
  .min(1, "DATABASE_URL is required")
  .refine((v) => /^postgres(ql)?:\/\//.test(v), "DATABASE_URL must be a postgresql:// connection string");

export const envSchema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    APP_ENV: z.enum(["local", "test", "preview", "production"]).default("local"),
    APP_URL: z.url().default("http://localhost:3000"),
    VERCEL: optionalString,

    DATABASE_URL: postgresUrl,
    DIRECT_DATABASE_URL: optionalString,
    DATABASE_POOL_MAX: intFromEnv(10, 1, 100),
    ALLOW_REMOTE_DATABASE: z
      .enum(["true", "false"])
      .default("false")
      .transform((v) => v === "true"),

    STORAGE_DRIVER: z.enum(["local", "supabase"]).default("local"),
    STORAGE_LOCAL_DIR: z.string().default(".data/uploads"),
    SUPABASE_URL: optionalString,
    SUPABASE_SERVICE_ROLE_KEY: optionalString,
    SUPABASE_STORAGE_BUCKET: z.string().default("documents"),

    // AI — intentionally lenient here; policy is resolved in server/ai/policy.ts
    AI_PROVIDER: z.enum(["mock", "gemini", "disabled"]).default("mock"),
    GEMINI_API_KEY: optionalString,
    GEMINI_MODEL: z.string().default("gemini-3.8-flash"),
    AI_BILLING_MODE: z.string().default("free_only"),
    AI_REQUEST_TIMEOUT_MS: intFromEnv(60_000, 1_000, 300_000),
    AI_PROJECT_MAX_REQUESTS_PER_MINUTE: intFromEnv(8, 1, 10_000),
    AI_PROJECT_MAX_REQUESTS_PER_DAY: intFromEnv(200, 1, 1_000_000),
    AI_USER_MAX_REQUESTS_PER_MINUTE: intFromEnv(5, 1, 10_000),
    AI_USER_MAX_REQUESTS_PER_DAY: intFromEnv(150, 1, 1_000_000),
    AI_MAX_INPUT_CHARS: intFromEnv(60_000, 1_000, 1_000_000),
    MOCK_AI_SCENARIO: z.enum(MOCK_AI_SCENARIOS).default("normal"),

    JOBS_MODE: z.enum(["worker", "inline"]).default("worker"),
    CRON_SECRET: optionalString,

    UPLOAD_MAX_BYTES: intFromEnv(25 * 1024 * 1024, 1024, 200 * 1024 * 1024),
    ALLOWED_REGISTRATION_EMAILS: csvList,
    OBSIDIAN_VAULT_PATH: optionalString,
    LOG_LEVEL: z.enum(["debug", "info", "warn", "error", "silent"]).default("info"),
  })
  .superRefine((env, ctx) => {
    const deployed = env.APP_ENV === "preview" || env.APP_ENV === "production";

    if (env.STORAGE_DRIVER === "supabase" && (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY)) {
      ctx.addIssue({
        code: "custom",
        path: ["STORAGE_DRIVER"],
        message: "STORAGE_DRIVER=supabase requires SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY",
      });
    }
    if (env.STORAGE_DRIVER === "local" && (env.VERCEL || deployed)) {
      ctx.addIssue({
        code: "custom",
        path: ["STORAGE_DRIVER"],
        message: "STORAGE_DRIVER=local is not allowed on Vercel/preview/production (ephemeral filesystem)",
      });
    }
    if (deployed && (!env.CRON_SECRET || env.CRON_SECRET.length < 16)) {
      ctx.addIssue({
        code: "custom",
        path: ["CRON_SECRET"],
        message: "CRON_SECRET (min 16 chars) is required in preview/production",
      });
    }
    if (deployed && env.APP_URL.startsWith("http://localhost")) {
      ctx.addIssue({ code: "custom", path: ["APP_URL"], message: "APP_URL must be the deployed URL" });
    }
    if (deployed && env.MOCK_AI_SCENARIO !== "normal") {
      ctx.addIssue({
        code: "custom",
        path: ["MOCK_AI_SCENARIO"],
        message: "MOCK_AI_SCENARIO is for local/test only",
      });
    }

    // Environment isolation: a deployed environment must never point at a loopback DB,
    // and a local environment must not silently point at a remote (possibly preview) DB.
    const host = databaseHost(env.DATABASE_URL);
    if (deployed && host && isLoopbackHost(host)) {
      ctx.addIssue({
        code: "custom",
        path: ["DATABASE_URL"],
        message: "preview/production DATABASE_URL must not point at a local database",
      });
    }
    if ((env.APP_ENV === "local" || env.APP_ENV === "test") && host && !isPrivateHost(host)) {
      if (!env.ALLOW_REMOTE_DATABASE) {
        ctx.addIssue({
          code: "custom",
          path: ["DATABASE_URL"],
          message:
            "local/test DATABASE_URL points at a remote host. Set ALLOW_REMOTE_DATABASE=true if this is intentional (never use preview credentials locally).",
        });
      }
    }
  });

export type Env = z.infer<typeof envSchema>;

export class ConfigError extends Error {
  constructor(public readonly issues: string[]) {
    super(`Invalid environment configuration:\n  - ${issues.join("\n  - ")}`);
    this.name = "ConfigError";
  }
}

/** Pure parser — used by getEnv() and by tests. Never echoes secret values. */
export function parseEnv(source: Record<string, string | undefined>): Env {
  // Treat empty strings as "unset" so `.env` templates with blank values behave intuitively.
  const cleaned: Record<string, string> = {};
  for (const [k, v] of Object.entries(source)) {
    if (typeof v === "string" && v.length > 0) cleaned[k] = v;
  }
  const result = envSchema.safeParse(cleaned);
  if (!result.success) {
    throw new ConfigError(result.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`));
  }
  return result.data;
}

let cached: Env | undefined;

export function getEnv(): Env {
  cached ??= parseEnv(process.env);
  return cached;
}

/** Test hook: forces re-reading process.env on next getEnv(). */
export function resetEnvCache(): void {
  cached = undefined;
}

export function databaseHost(url: string): string | undefined {
  try {
    return new URL(url).hostname.replace(/^\[|\]$/g, "");
  } catch {
    return undefined;
  }
}

export function isLoopbackHost(host: string): boolean {
  return host === "localhost" || host === "127.0.0.1" || host === "::1" || host.endsWith(".localhost");
}

/**
 * Loopback, single-label hostnames (Docker Compose service names such as `postgres`)
 * and RFC 1918 addresses. Public managed databases (e.g. *.supabase.co) are never private.
 */
export function isPrivateHost(host: string): boolean {
  if (isLoopbackHost(host)) return true;
  if (!host.includes(".") && !host.includes(":")) return true;
  const m = /^(\d+)\.(\d+)\.\d+\.\d+$/.exec(host);
  if (!m) return false;
  const a = Number(m[1]);
  const b = Number(m[2]);
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}
