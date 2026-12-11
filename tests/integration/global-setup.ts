import { randomUUID } from "node:crypto";
import os from "node:os";
import path from "node:path";
import type { TestProject } from "vitest/node";
import {
  getFreePort,
  migrateDeploy,
  startEmbeddedPostgres,
  type EmbeddedDb,
} from "../../infra/scripts/lib/embedded-pg";

declare module "vitest" {
  export interface ProvidedContext {
    databaseUrl: string;
  }
}

/**
 * Starts one throwaway PostgreSQL cluster for the whole run (or uses TEST_DATABASE_URL),
 * applies all migrations, and shares the URL with test workers via provide/inject.
 */
export default async function setup(project: TestProject) {
  let db: EmbeddedDb | undefined;
  let url = process.env.TEST_DATABASE_URL;
  if (!url) {
    const port = await getFreePort();
    db = await startEmbeddedPostgres({
      dataDir: path.join(os.tmpdir(), `paw-test-${randomUUID()}`),
      port,
      database: "paw_test",
      persistent: false,
      quiet: true,
    });
    url = db.url;
  }
  await migrateDeploy(url);
  project.provide("databaseUrl", url);

  return async () => {
    await db?.stop();
  };
}
