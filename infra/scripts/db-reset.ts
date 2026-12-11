/**
 * `npm run db:reset` — drops and recreates the schema, re-applies migrations, clears local uploads.
 * Guarded: only APP_ENV=local|test with a loopback database host.
 */
import { config } from "dotenv";
import { spawnSync } from "node:child_process";
import { rmSync } from "node:fs";
import path from "node:path";

config({ path: [".env.local", ".env"], quiet: true });

const { getEnv } = await import("@/server/config/env");
const { assertSafeToDestroyDatabase } = await import("@/server/config/safety");

const env = getEnv();
assertSafeToDestroyDatabase(env);

console.log(`Resetting database on ${new URL(env.DATABASE_URL).host} (APP_ENV=${env.APP_ENV}) …`);
const res = spawnSync(
  process.execPath,
  [path.join("node_modules", "prisma", "build", "index.js"), "migrate", "reset", "--force"],
  {
    stdio: "inherit",
    env: { ...process.env, DIRECT_DATABASE_URL: "" },
  },
);
if (res.status !== 0) process.exit(res.status ?? 1);

if (env.STORAGE_DRIVER === "local") {
  rmSync(path.resolve(env.STORAGE_LOCAL_DIR), { recursive: true, force: true });
  console.log(`Cleared ${env.STORAGE_LOCAL_DIR}`);
}
console.log("Reset complete. Run `npm run db:seed` for demo data.");
