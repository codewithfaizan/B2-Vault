import { logger } from "@/server/observability/logger";
import { drainJobs } from "./drain";

const log = logger.child({ component: "job-loop" });

export interface JobLoopOptions {
  workerId: string;
  signal: AbortSignal;
  idleMinMs?: number;
  idleMaxMs?: number;
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const t = setTimeout(resolve, ms);
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(t);
        resolve();
      },
      { once: true },
    );
  });
}

/**
 * Worker polling loop with idle backoff (1s → 5s). On SIGTERM the signal aborts: the current
 * step finishes, the job is released back to the queue, and the loop exits.
 */
export async function runJobLoop(opts: JobLoopOptions): Promise<void> {
  const idleMin = opts.idleMinMs ?? 1_000;
  const idleMax = opts.idleMaxMs ?? 5_000;
  let idle = idleMin;
  log.info("job loop started", { workerId: opts.workerId });
  while (!opts.signal.aborted) {
    try {
      const { processed } = await drainJobs({
        workerId: opts.workerId,
        budgetMs: 60_000,
        signal: opts.signal,
      });
      idle = processed > 0 ? idleMin : Math.min(idle * 2, idleMax);
    } catch (e) {
      log.error("drain failed; backing off", { error: e });
      idle = idleMax;
    }
    if (!opts.signal.aborted) await sleep(idle, opts.signal);
  }
}
