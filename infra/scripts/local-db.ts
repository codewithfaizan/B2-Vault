/**
 * `npm run db:local` — persistent local PostgreSQL without Docker.
 *
 * Starts PostgreSQL 17 (npm-distributed binaries) with data in .data/postgres,
 * creates the `paw_local` database, applies migrations, and keeps running until Ctrl+C.
 */
import { config } from "dotenv";
import path from "node:path";
import { migrateDeploy, startEmbeddedPostgres } from "./lib/embedded-pg";

config({ path: [".env.local", ".env"], quiet: true });

// Follow DATABASE_URL when it targets this embedded server (loopback); otherwise use defaults.
function target(): { port: number; database: string } {
  try {
    const url = new URL(process.env.DATABASE_URL ?? "");
    if (["localhost", "127.0.0.1"].includes(url.hostname) && url.port) {
      return { port: Number(url.port), database: url.pathname.slice(1) || "paw_local" };
    }
  } catch {
    /* fall through */
  }
  return { port: Number(process.env.PAW_DB_PORT ?? 54329), database: "paw_local" };
}

const { port, database } = target();
const dataDir = path.resolve(".data", "postgres");

async function main() {
  console.log(`Starting local PostgreSQL on port ${port} (database: ${database}, data: ${dataDir}) …`);
  const db = await startEmbeddedPostgres({ dataDir, port, database, persistent: true, quiet: true });
  console.log("PostgreSQL is running. Applying migrations …");
  try {
    await migrateDeploy(db.url);
    console.log("Migrations applied.");
  } catch (e) {
    console.error(String(e));
    console.error("Continuing without migrations — fix the error above and run `npm run db:migrate`.");
  }
  console.log(`\nDATABASE_URL=${db.url.replace("127.0.0.1", "localhost")}\n`);
  console.log("Press Ctrl+C to stop.");

  let stopping = false;
  const shutdown = async () => {
    if (stopping) return;
    stopping = true;
    console.log("\nStopping PostgreSQL …");
    await db.stop();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
  // Keep the event loop alive.
  setInterval(() => {}, 1 << 30);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
