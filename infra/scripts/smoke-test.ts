export {};

/**
 * Deployment smoke test: `SMOKE_BASE_URL=https://… npm run test:smoke`
 * Read-only: checks liveness, readiness, security headers, and that the API rejects
 * unauthenticated access. Never creates data and never triggers AI calls.
 */
const base = process.env.SMOKE_BASE_URL?.replace(/\/$/, "");
if (!base) {
  console.error("SMOKE_BASE_URL is required");
  process.exit(2);
}

const headers: Record<string, string> = {};
if (process.env.VERCEL_AUTOMATION_BYPASS_SECRET) {
  headers["x-vercel-protection-bypass"] = process.env.VERCEL_AUTOMATION_BYPASS_SECRET;
}

let failures = 0;
async function check(name: string, fn: () => Promise<void>) {
  try {
    await fn();
    console.log(`✔ ${name}`);
  } catch (e) {
    failures++;
    console.error(`✘ ${name}: ${e instanceof Error ? e.message : String(e)}`);
  }
}
function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg);
}

await check("liveness /api/health", async () => {
  const res = await fetch(`${base}/api/health`, { headers });
  assert(res.status === 200, `status ${res.status}`);
  const body = (await res.json()) as { status?: string; appEnv?: string };
  assert(body.status === "ok", "status != ok");
  console.log(`  appEnv=${body.appEnv}`);
});

await check("readiness /api/health/ready", async () => {
  const res = await fetch(`${base}/api/health/ready`, { headers });
  const body = (await res.json()) as { status?: string; checks?: Record<string, { status: string }> };
  assert(res.status === 200, `status ${res.status}: ${JSON.stringify(body.checks)}`);
});

await check("security headers", async () => {
  const res = await fetch(`${base}/login`, { headers });
  assert(res.headers.get("x-frame-options") === "DENY", "missing X-Frame-Options");
  assert(res.headers.get("content-security-policy")?.includes("frame-ancestors 'none'"), "missing CSP");
  assert(res.headers.get("x-content-type-options") === "nosniff", "missing nosniff");
});

await check("API requires authentication", async () => {
  for (const p of ["/api/exams", "/api/notes", "/api/memory", "/api/account/export", "/api/audit"]) {
    const res = await fetch(`${base}${p}`, { headers });
    assert(res.status === 401, `${p}: expected 401, got ${res.status}`);
  }
});

await check("pages redirect to sign-in", async () => {
  const res = await fetch(`${base}/settings`, { headers, redirect: "manual" });
  assert([302, 307, 308].includes(res.status), `expected a redirect, got ${res.status}`);
  assert(res.headers.get("location")?.includes("/login"), "redirect does not go to /login");
});

await check("cross-origin state changes are rejected", async () => {
  const res = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { ...headers, "content-type": "application/json", origin: "https://attacker.invalid" },
    body: JSON.stringify({ email: "smoke@example.invalid", password: "x" }),
  });
  assert(res.status === 403, `expected 403, got ${res.status}`);
});

await check("job drain endpoint is not open", async () => {
  const res = await fetch(`${base}/api/jobs/drain`, { headers });
  assert([401, 404].includes(res.status), `expected 401/404, got ${res.status}`);
});

if (base.startsWith("https://")) {
  await check("HSTS on HTTPS", async () => {
    const res = await fetch(`${base}/login`, { headers });
    assert(res.headers.get("strict-transport-security")?.includes("max-age="), "missing HSTS");
  });
}

if (failures > 0) {
  console.error(`${failures} smoke check(s) failed`);
  process.exit(1);
}
console.log("All smoke checks passed");
