/**
 * Playwright web server: a throwaway PostgreSQL cluster + migrations + the Next.js app on
 * E2E_PORT, with the mock AI provider and inline jobs (no separate worker). Everything is
 * removed when Playwright stops the server.
 *
 * E2E_SERVER=dev runs `next dev` instead of the production build (faster local iteration).
 */
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { getFreePort, migrateDeploy, startEmbeddedPostgres } from "../../infra/scripts/lib/embedded-pg";

const port = Number(process.env.E2E_PORT ?? 3100);
const mode = process.env.E2E_SERVER === "dev" ? "dev" : "start";

async function main() {
  const tmp = mkdtempSync(path.join(os.tmpdir(), "paw-e2e-"));
  const db = await startEmbeddedPostgres({
    dataDir: path.join(tmp, "pg"),
    port: await getFreePort(),
    database: "paw_e2e",
    persistent: false,
    quiet: true,
  });
  await migrateDeploy(db.url);

  const nextBin = path.join("node_modules", "next", "dist", "bin", "next");
  const child = spawn(process.execPath, [nextBin, mode, "-p", String(port)], {
    stdio: "inherit",
    env: {
      ...process.env,
      APP_ENV: "test",
      APP_URL: `http://localhost:${port}`,
      DATABASE_URL: db.url,
      DIRECT_DATABASE_URL: "",
      AI_PROVIDER: "mock",
      MOCK_AI_SCENARIO: "normal",
      GEMINI_API_KEY: "",
      STORAGE_DRIVER: "local",
      STORAGE_LOCAL_DIR: path.join(tmp, "uploads"),
      JOBS_MODE: "inline",
      OBSIDIAN_VAULT_PATH: "",
      ALLOWED_REGISTRATION_EMAILS: "",
      LOG_LEVEL: "warn",
      NEXT_TELEMETRY_DISABLED: "1",
    },
  });

  let stopping = false;
  const stop = async (code = 0) => {
    if (stopping) return;
    stopping = true;
    child.kill();
    await db.stop().catch(() => undefined);
    rmSync(tmp, { recursive: true, force: true });
    process.exit(code);
  };
  child.on("exit", (code) => void stop(code ?? 0));
  for (const s of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(s, () => void stop(0));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
