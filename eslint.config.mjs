import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
import prettier from "eslint-config-prettier/flat";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  prettier,
  {
    rules: {
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrorsIgnorePattern: "^_" },
      ],
      "@typescript-eslint/consistent-type-imports": ["error", { fixStyle: "inline-type-imports" }],
      "no-console": ["error", { allow: ["warn", "error"] }],
    },
  },
  // Module boundary: UI code never imports server code (secrets, Prisma, AI providers).
  {
    files: ["src/components/**", "src/lib/**", "src/contracts/**"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["@/server/*", "@/server/**", "@/generated/*"],
              message: "Client-safe code must not import server modules.",
            },
          ],
        },
      ],
    },
  },
  // Module boundary: domain logic is pure — no I/O, no providers, no Prisma.
  {
    files: ["src/server/domain/**"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: [
                "@/server/db/*",
                "@/server/ai/*",
                "@/server/storage/*",
                "@/server/jobs/*",
                "@/server/modules/*",
                "@/generated/*",
                "@prisma/*",
                "@google/genai",
                "node:fs",
                "node:fs/*",
              ],
              message: "Domain code must stay pure (no database, AI, storage or filesystem access).",
            },
          ],
        },
      ],
    },
  },
  // Infrastructure scripts and the worker are Node CLIs that log to the console.
  {
    files: ["infra/**", "worker/**", "prisma/**", "tests/**", "playwright.config.ts"],
    rules: { "no-console": "off" },
  },
  globalIgnores([
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    "src/generated/**",
    ".data/**",
    "coverage/**",
    "playwright-report/**",
    "test-results/**",
  ]),
]);

export default eslintConfig;
