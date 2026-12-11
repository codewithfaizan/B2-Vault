import { spawn } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { createServer } from "node:net";
import path from "node:path";
import EmbeddedPostgres from "embedded-postgres";

export interface EmbeddedDb {
  url: string;
  port: number;
  stop: () => Promise<void>;
}

export async function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      if (addr && typeof addr === "object") {
        const { port } = addr;
        srv.close(() => resolve(port));
      } else {
        srv.close(() => reject(new Error("Could not determine a free port")));
      }
    });
  });
}

export async function isPortInUse(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const srv = createServer();
    srv.once("error", () => resolve(true));
    srv.once("listening", () => srv.close(() => resolve(false)));
    srv.listen(port, "127.0.0.1");
  });
}

/**
 * Starts a PostgreSQL cluster from npm-distributed binaries.
 * `persistent: false` deletes the data directory on stop (tests).
 */
export async function startEmbeddedPostgres(opts: {
  dataDir: string;
  port: number;
  database: string;
  persistent: boolean;
  user?: string;
  password?: string;
  quiet?: boolean;
}): Promise<EmbeddedDb> {
  const user = opts.user ?? "postgres";
  const password = opts.password ?? "postgres";
  if (await isPortInUse(opts.port)) {
    throw new Error(
      `Port ${opts.port} is already in use. Stop the other process or choose another port (PAW_DB_PORT).`,
    );
  }
  mkdirSync(path.dirname(opts.dataDir), { recursive: true });
  const pg = new EmbeddedPostgres({
    databaseDir: opts.dataDir,
    port: opts.port,
    user,
    password,
    authMethod: "scram-sha-256",
    persistent: opts.persistent,
    initdbFlags: ["--encoding=UTF8", "--locale=C"],
    // Server default timezone UTC (managed Postgres hosts default to UTC too).
    postgresFlags: ["-c", "timezone=UTC"],
    onLog: opts.quiet ? () => {} : (m) => process.stdout.write(`[postgres] ${m}`),
    onError: (e) => {
      if (!opts.quiet) process.stderr.write(`[postgres] ${String(e)}\n`);
    },
  });

  const initialised = existsSync(path.join(opts.dataDir, "PG_VERSION"));
  if (!initialised) await pg.initialise();
  await pg.start();

  const client = pg.getPgClient("postgres", "127.0.0.1");
  await client.connect();
  try {
    const exists = await client.query("SELECT 1 FROM pg_database WHERE datname = $1", [opts.database]);
    if (exists.rowCount === 0) await client.query(`CREATE DATABASE "${opts.database.replace(/"/g, "")}"`);
  } finally {
    await client.end();
  }

  return {
    url: `postgresql://${user}:${password}@127.0.0.1:${opts.port}/${opts.database}`,
    port: opts.port,
    stop: () => pg.stop(),
  };
}

/** Runs `prisma migrate deploy` against the given database URL. */
export async function migrateDeploy(databaseUrl: string, cwd = process.cwd()): Promise<void> {
  const prismaCli = path.join(cwd, "node_modules", "prisma", "build", "index.js");
  await new Promise<void>((resolve, reject) => {
    let output = "";
    const child = spawn(process.execPath, [prismaCli, "migrate", "deploy"], {
      cwd,
      env: { ...process.env, DATABASE_URL: databaseUrl, DIRECT_DATABASE_URL: "" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    child.stdout.on("data", (d) => (output += String(d)));
    child.stderr.on("data", (d) => (output += String(d)));
    child.on("error", reject);
    child.on("exit", (code) =>
      code === 0 ? resolve() : reject(new Error(`prisma migrate deploy failed (exit ${code}):\n${output}`)),
    );
  });
}
