import { after } from "next/server";
import { getEnv } from "@/server/config/env";
import { logger } from "@/server/observability/logger";

/**
 * In serverless (JOBS_MODE=inline), opportunistically drain jobs after the response is sent.
 * Durability does not depend on this: jobs live in Postgres, and if the invocation is killed
 * the lease expires and the cron/drain endpoint (or the next request) resumes from the checkpoint.
 * In worker mode this is a no-op — the worker process picks jobs up.
 */
export function scheduleDrain(opts: { jobId?: string; budgetMs?: number } = {}): void {
  if (getEnv().JOBS_MODE !== "inline") return;
  try {
    after(async () => {
      const { drainJobs } = await import("./drain");
      await drainJobs({ budgetMs: opts.budgetMs ?? 45_000, jobId: opts.jobId, maxJobs: 5 });
    });
  } catch (e) {
    // Outside a request scope (scripts/tests): nothing to schedule.
    logger.debug("scheduleDrain skipped", { error: e });
  }
}
