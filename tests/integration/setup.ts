import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeEach, inject } from "vitest";
import { resetEnvCache } from "@/server/config/env";
import { disconnectDb } from "@/server/db/client";

process.env.DATABASE_URL = inject("databaseUrl");
process.env.APP_ENV = "test";
process.env.APP_URL = "http://localhost:3000";
process.env.AI_PROVIDER = "mock";
process.env.MOCK_AI_SCENARIO = "normal";
process.env.STORAGE_DRIVER = "local";
process.env.STORAGE_LOCAL_DIR = mkdtempSync(path.join(os.tmpdir(), "paw-uploads-"));
process.env.JOBS_MODE = "worker";
process.env.LOG_LEVEL = "silent";
resetEnvCache();

beforeEach(() => {
  resetEnvCache();
});

afterAll(async () => {
  await disconnectDb();
});
