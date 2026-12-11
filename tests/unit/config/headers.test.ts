import { afterEach, describe, expect, it, vi } from "vitest";

async function headersFor(env: Record<string, string>) {
  vi.resetModules();
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
  const { default: config } = await import("../../../next.config");
  const rules = await config.headers!();
  return Object.fromEntries(rules[0]!.headers.map((h) => [h.key, h.value]));
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("security headers", () => {
  it("sets a strict baseline on every route", async () => {
    const h = await headersFor({ NODE_ENV: "production", APP_URL: "http://localhost:3000" });
    expect(h["Content-Security-Policy"]).toContain("frame-ancestors 'none'");
    expect(h["Content-Security-Policy"]).toContain("object-src 'none'");
    expect(h["Content-Security-Policy"]).not.toContain("unsafe-eval");
    expect(h["X-Content-Type-Options"]).toBe("nosniff");
    expect(h["X-Frame-Options"]).toBe("DENY");
    expect(h["Cross-Origin-Opener-Policy"]).toBe("same-origin");
    expect(h["Referrer-Policy"]).toBe("strict-origin-when-cross-origin");
  });

  it("adds HSTS and upgrade-insecure-requests only for HTTPS deployments", async () => {
    const local = await headersFor({ NODE_ENV: "production", APP_URL: "http://localhost:3000" });
    expect(local["Strict-Transport-Security"]).toBeUndefined();
    expect(local["Content-Security-Policy"]).not.toContain("upgrade-insecure-requests");
    const deployed = await headersFor({ NODE_ENV: "production", APP_URL: "https://study.example.com" });
    expect(deployed["Strict-Transport-Security"]).toMatch(/max-age=31536000/);
    expect(deployed["Content-Security-Policy"]).toContain("upgrade-insecure-requests");
  });
});
