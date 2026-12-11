import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const r = (p: string) => fileURLToPath(new URL(p, import.meta.url));

const dbProject = {
  globalSetup: ["tests/integration/global-setup.ts"],
  setupFiles: ["tests/integration/setup.ts"],
  testTimeout: 30_000,
  hookTimeout: 180_000,
  // One ephemeral cluster per run; files run sequentially to keep the pool small and timing stable.
  fileParallelism: false,
};

export default defineConfig({
  resolve: {
    alias: {
      "@": r("./src"),
      // `server-only` throws outside the React Server condition; tests run in plain Node.
      "server-only": r("./tests/helpers/server-only-stub.ts"),
    },
  },
  test: {
    environment: "node",
    restoreMocks: true,
    projects: [
      {
        extends: true,
        test: { name: "unit", include: ["tests/unit/**/*.test.ts"], setupFiles: ["tests/unit/setup.ts"] },
      },
      {
        extends: true,
        test: {
          name: "contract",
          include: ["tests/contract/**/*.test.ts"],
          setupFiles: ["tests/unit/setup.ts"],
        },
      },
      {
        extends: true,
        test: { name: "integration", include: ["tests/integration/**/*.test.ts"], ...dbProject },
      },
      { extends: true, test: { name: "evals", include: ["tests/evals/*.test.ts"], ...dbProject } },
      {
        extends: true,
        test: { name: "live", include: ["tests/evals/live/**/*.test.ts"], testTimeout: 120_000 },
      },
    ],
  },
});
