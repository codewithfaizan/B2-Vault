import { describe, expect, it } from "vitest";
import { getFreePort, isPortInUse, startEmbeddedPostgres } from "../../infra/scripts/lib/embedded-pg";
import { resetEnvCache } from "@/server/config/env";
import { disconnectDb } from "@/server/db/client";
import { checkDatabase, getReadiness } from "@/server/modules/health/service";
import { GET as liveness } from "@/app/api/health/route";
import { GET as readiness } from "@/app/api/health/ready/route";

describe("health checks (FR-024)", () => {
  it("liveness responds without touching dependencies", async () => {
    const res = await liveness(
      new Request("http://localhost/api/health", { headers: { "x-request-id": "abc" } }),
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({
      status: "ok",
      service: "personal-ai-workspace",
      appEnv: "test",
      requestId: "abc",
    });
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("readiness is ok with a reachable database", async () => {
    const r = await getReadiness();
    expect(r.status).toBe("ok");
    expect(r.checks.database?.status).toBe("ok");
    expect(r.checks.config?.status).toBe("ok");
    const res = await readiness(new Request("http://localhost/api/health/ready"));
    expect(res.status).toBe(200);
  });

  it("readiness fails with a controlled message when the database is unavailable", async () => {
    const original = process.env.DATABASE_URL;
    const deadPort = await getFreePort(); // nothing listens here
    process.env.DATABASE_URL = `postgresql://postgres:postgres@127.0.0.1:${deadPort}/nope`;
    resetEnvCache();
    await disconnectDb();
    try {
      const result = await checkDatabase();
      expect(result.status).toBe("fail");
      expect(result.message).toMatch(/unavailable|timed out|failed/i);
      expect(result.message).not.toContain("postgres:postgres"); // never leak credentials
    } finally {
      process.env.DATABASE_URL = original;
      resetEnvCache();
      await disconnectDb();
    }
  });

  it("readiness reports invalid configuration without running dependent checks", async () => {
    const original = process.env.DATABASE_URL;
    delete process.env.DATABASE_URL;
    resetEnvCache();
    try {
      const r = await getReadiness();
      expect(r.status).toBe("fail");
      expect(r.checks.config?.message).toMatch(/DATABASE_URL/);
      expect(r.checks.database).toBeUndefined();
      const res = await readiness(new Request("http://localhost/api/health/ready"));
      expect(res.status).toBe(503);
    } finally {
      process.env.DATABASE_URL = original;
      resetEnvCache();
    }
  });

  it("refuses to start a database on an occupied port with an actionable error", async () => {
    const url = new URL(process.env.DATABASE_URL!);
    const port = Number(url.port);
    if (process.env.TEST_DATABASE_URL) return; // only meaningful for the embedded cluster
    expect(await isPortInUse(port)).toBe(true);
    await expect(
      startEmbeddedPostgres({ dataDir: "unused", port, database: "x", persistent: false, quiet: true }),
    ).rejects.toThrow(/already in use/);
  });
});
