/**
 * Background worker entry point (`npm run worker:dev` / `npm run worker:start`).
 * Loads the same env files as Next.js, validates configuration, waits for the database,
 * then runs the job loop until SIGINT/SIGTERM.
 */
import { config } from "dotenv";

config({ path: [".env.local", ".env"], quiet: true });

const { runWorker } = await import("@/server/jobs/worker-main");
await runWorker();
