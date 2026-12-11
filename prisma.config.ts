import { config } from "dotenv";
import { defineConfig } from "prisma/config";

// Load .env.local then .env without overriding variables already set by the shell/CI.
config({ path: [".env.local", ".env"], quiet: true });

// Migrations use the direct (non-pooled) URL when provided (Supabase); runtime uses DATABASE_URL.
const url = process.env.DIRECT_DATABASE_URL || process.env.DATABASE_URL;

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
    seed: "tsx prisma/seed.ts",
  },
  datasource: {
    // `prisma generate` does not need a URL; migrate/studio do and will report a clear error.
    url: url ?? "",
  },
});
