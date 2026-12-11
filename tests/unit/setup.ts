import { beforeEach } from "vitest";
import { resetEnvCache } from "@/server/config/env";

// Unit tests never touch a real database or a real AI provider.
process.env.APP_ENV = "test";
process.env.DATABASE_URL ??= "postgresql://test:test@127.0.0.1:1/unit_tests_have_no_db";
process.env.AI_PROVIDER = "mock";
process.env.LOG_LEVEL = "silent";

beforeEach(() => {
  resetEnvCache();
});
