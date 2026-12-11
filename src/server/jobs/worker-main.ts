import { hostname } from "node:os";
import { ConfigError, getEnv } from "@/server/config/env";
import { disconnectDb, getDb } from "@/server/db/client";
import { logger } from "@/server/observability/logger";

const log = logger.child({ component: "worker" });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Waits for the database with capped exponential backoff (database outage / slow start). */
export async function waitForDatabase(maxWaitMs = 120_000): Promise<void> {
  const started = Date.now();
  let delay = 500;
  for (;;) {
    try {
      await getDb().$queryRaw`SELECT 1`;
      return;
    } catch {
      if (Date.now() - started > maxWaitMs) throw new Error("Database did not become available in time");
      log.warn("database unavailable, retrying", { retryInMs: delay });
      await sleep(delay);
      delay = Math.min(delay * 2, 10_000);
    }
  }
}

export async function runWorker(): Promise<void> {
  let env;
  try {
    env = getEnv();
  } catch (e) {
    if (e instanceof ConfigError) {
      console.error(e.message);
      process.exit(1);
    }
    throw e;
  }

  const workerId = `${hostname()}:${process.pid}`;
  const controller = new AbortController();
  const shutdown = (signal: string) => {
    if (controller.signal.aborted) return;
    log.info("shutdown requested; finishing current step", { signal });
    controller.abort();
  };
  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));

  log.info("worker starting", { workerId, appEnv: env.APP_ENV, jobsMode: env.JOBS_MODE });
  await waitForDatabase();

  const { runJobLoop } = await import("./loop");
  await runJobLoop({ workerId, signal: controller.signal });

  await disconnectDb();
  log.info("worker stopped", { workerId });
}
