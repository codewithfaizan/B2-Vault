import { describe, expect, it } from "vitest";
import { ConfigError, parseEnv } from "@/server/config/env";

const LOCAL_DB = "postgresql://postgres:postgres@localhost:54329/paw_local";
const REMOTE_DB = "postgresql://u:p@db.abcd.supabase.example:5432/postgres";

function issuesOf(fn: () => unknown): string[] {
  try {
    fn();
  } catch (e) {
    if (e instanceof ConfigError) return e.issues;
    throw e;
  }
  return [];
}

describe("parseEnv", () => {
  it("applies safe local defaults", () => {
    const env = parseEnv({ DATABASE_URL: LOCAL_DB });
    expect(env.APP_ENV).toBe("local");
    expect(env.AI_PROVIDER).toBe("mock");
    expect(env.GEMINI_MODEL).toBe("gemini-3.8-flash");
    expect(env.AI_BILLING_MODE).toBe("free_only");
    expect(env.STORAGE_DRIVER).toBe("local");
    expect(env.JOBS_MODE).toBe("worker");
    expect(env.UPLOAD_MAX_BYTES).toBe(25 * 1024 * 1024);
  });

  it("fails fast with a readable message when DATABASE_URL is missing", () => {
    const issues = issuesOf(() => parseEnv({}));
    expect(issues.join("\n")).toMatch(/DATABASE_URL/);
  });

  it("rejects non-postgres database URLs", () => {
    expect(issuesOf(() => parseEnv({ DATABASE_URL: "mysql://x" })).join()).toMatch(/postgresql/);
  });

  it("treats empty strings as unset (blank template values)", () => {
    const env = parseEnv({ DATABASE_URL: LOCAL_DB, GEMINI_API_KEY: "", CRON_SECRET: "" });
    expect(env.GEMINI_API_KEY).toBeUndefined();
    expect(env.CRON_SECRET).toBeUndefined();
  });

  it("never echoes secret values in error messages", () => {
    const secret = "super-secret-service-role-key-value";
    const issues = issuesOf(() =>
      parseEnv({ DATABASE_URL: "nope", SUPABASE_SERVICE_ROLE_KEY: secret, STORAGE_DRIVER: "supabase" }),
    );
    expect(issues.join()).not.toContain(secret);
  });

  it("does not crash on AI misconfiguration (handled as AI-unavailable state)", () => {
    const env = parseEnv({
      DATABASE_URL: LOCAL_DB,
      AI_PROVIDER: "gemini",
      AI_BILLING_MODE: "paid",
      GEMINI_MODEL: "x",
    });
    expect(env.AI_PROVIDER).toBe("gemini");
    expect(env.GEMINI_API_KEY).toBeUndefined();
  });

  it("parses the registration allowlist", () => {
    const env = parseEnv({ DATABASE_URL: LOCAL_DB, ALLOWED_REGISTRATION_EMAILS: " A@x.com, b@y.org ,," });
    expect(env.ALLOWED_REGISTRATION_EMAILS).toEqual(["a@x.com", "b@y.org"]);
  });

  it("rejects numeric limits out of range", () => {
    expect(issuesOf(() => parseEnv({ DATABASE_URL: LOCAL_DB, UPLOAD_MAX_BYTES: "1" })).join()).toMatch(
      /UPLOAD_MAX_BYTES/,
    );
  });
});

describe("environment isolation (E2E-013)", () => {
  const preview = {
    APP_ENV: "preview",
    APP_URL: "https://paw-preview.vercel.app",
    DATABASE_URL: REMOTE_DB,
    STORAGE_DRIVER: "supabase",
    SUPABASE_URL: "https://abcd.supabase.co",
    SUPABASE_SERVICE_ROLE_KEY: "service-role",
    CRON_SECRET: "0123456789abcdef0123",
    JOBS_MODE: "inline",
  };

  it("accepts a well-formed preview configuration", () => {
    expect(parseEnv(preview).APP_ENV).toBe("preview");
  });

  it("rejects a preview environment pointing at a local database", () => {
    expect(issuesOf(() => parseEnv({ ...preview, DATABASE_URL: LOCAL_DB })).join()).toMatch(
      /must not point at a local database/,
    );
  });

  it("rejects a local environment pointing at a remote database unless explicitly allowed", () => {
    expect(issuesOf(() => parseEnv({ DATABASE_URL: REMOTE_DB })).join()).toMatch(/remote host/);
    expect(parseEnv({ DATABASE_URL: REMOTE_DB, ALLOW_REMOTE_DATABASE: "true" }).DATABASE_URL).toBe(REMOTE_DB);
  });

  it("treats Docker service names and private IPs as local, public hosts as remote", () => {
    expect(parseEnv({ DATABASE_URL: "postgresql://paw:paw@postgres:5432/paw_local" }).APP_ENV).toBe("local");
    expect(parseEnv({ DATABASE_URL: "postgresql://paw:paw@192.168.1.20:5432/x" }).APP_ENV).toBe("local");
    expect(issuesOf(() => parseEnv({ DATABASE_URL: "postgresql://u:p@8.8.8.8:5432/x" })).join()).toMatch(
      /remote host/,
    );
  });

  it("forbids local filesystem storage on Vercel / preview", () => {
    expect(issuesOf(() => parseEnv({ ...preview, STORAGE_DRIVER: "local" })).join()).toMatch(/not allowed/);
    expect(issuesOf(() => parseEnv({ DATABASE_URL: LOCAL_DB, VERCEL: "1" })).join()).toMatch(/not allowed/);
  });

  it("requires CRON_SECRET and a real APP_URL in preview", () => {
    const issues = issuesOf(() =>
      parseEnv({ ...preview, CRON_SECRET: "short", APP_URL: "http://localhost:3000" }),
    );
    expect(issues.join()).toMatch(/CRON_SECRET/);
    expect(issues.join()).toMatch(/APP_URL/);
  });

  it("requires Supabase credentials when the supabase storage driver is selected", () => {
    expect(issuesOf(() => parseEnv({ ...preview, SUPABASE_URL: "" })).join()).toMatch(/SUPABASE_URL/);
  });

  it("forbids mock failure scenarios outside local/test", () => {
    expect(issuesOf(() => parseEnv({ ...preview, MOCK_AI_SCENARIO: "quota_exhausted" })).join()).toMatch(
      /MOCK_AI_SCENARIO/,
    );
  });
});
