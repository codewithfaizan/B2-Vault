import { randomUUID } from "node:crypto";
import { getDb, type Db } from "@/server/db/client";
import { logger } from "@/server/observability/logger";
import { claimNextJob } from "./queue";
import { runClaimedJob, type RunOutcome } from "./runner";
import "./handlers";

const log = logger.child({ component: "job-drain" });

export interface DrainOptions {
  db?: Db;
  workerId?: string;
  /** Total wall-clock budget. Steps never start after it; in-flight jobs are released. */
  budgetMs: number;
  maxJobs?: number;
  types?: string[];
  jobId?: string;
  signal?: AbortSignal;
}

export interface DrainResult {
  processed: number;
  outcomes: Partial<Record<RunOutcome, number>>;
}

/** Claims and runs jobs until the queue is empty, the budget is spent, or the signal aborts. */
export async function drainJobs(opts: DrainOptions): Promise<DrainResult> {
  const db = opts.db ?? getDb();
  const workerId = opts.workerId ?? `drain:${randomUUID().slice(0, 8)}`;
  const deadline = Date.now() + opts.budgetMs;
  const maxJobs = opts.maxJobs ?? Number.POSITIVE_INFINITY;
  const result: DrainResult = { processed: 0, outcomes: {} };

  while (result.processed < maxJobs && Date.now() < deadline && !opts.signal?.aborted) {
    const id = await claimNextJob(db, workerId, { jobId: opts.jobId, types: opts.types });
    if (!id) break;
    let outcome: RunOutcome;
    try {
      outcome = await runClaimedJob(db, id, workerId, { deadline, signal: opts.signal });
    } catch (e) {
      // Infrastructure failure mid-run (e.g. DB outage): the lease expires and the job is reclaimed later.
      log.error("job run crashed", { jobId: id, error: e });
      outcome = "LOST_LEASE";
    }
    result.processed++;
    result.outcomes[outcome] = (result.outcomes[outcome] ?? 0) + 1;
    if (opts.jobId) break;
  }
  return result;
}
