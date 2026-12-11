import { ZodError } from "zod";
import type { Prisma } from "@/generated/prisma/client";
import type { Db } from "@/server/db/client";
import { mapDbError } from "@/server/db/errors";
import { isAppError } from "@/server/http/errors";
import { logger } from "@/server/observability/logger";
import { StorageError } from "@/server/storage/types";
import { backoffMs, DEFAULT_LEASE_MS, heartbeat } from "./queue";
import { getJobHandler } from "./registry";
import { JobCancelledError, JobTerminalError, type JobState } from "./types";

const log = logger.child({ component: "job-runner" });
const DEFAULT_STEP_TIMEOUT_MS = 5 * 60_000;

export type RunOutcome = "SUCCEEDED" | "FAILED" | "RETRY_SCHEDULED" | "CANCELLED" | "RELEASED" | "LOST_LEASE";

export interface RunOptions {
  signal?: AbortSignal;
  /** Wall-clock deadline (serverless budget). No new step starts after it; the job is released. */
  deadline?: number;
  leaseMs?: number;
}

interface Classified {
  code: string;
  message: string;
  retryable: boolean;
}

function classify(e: unknown): Classified {
  if (e instanceof JobTerminalError) return { code: e.code, message: e.message, retryable: false };
  if (isAppError(e)) return { code: e.code, message: e.message, retryable: e.retryable };
  if (e instanceof ZodError) return { code: "INVALID_DATA", message: "Invalid data", retryable: false };
  if (e instanceof StorageError) {
    return {
      code: `STORAGE_${e.kind.toUpperCase()}`,
      message: e.message,
      retryable: e.kind === "unavailable",
    };
  }
  const mapped = mapDbError(e);
  if (mapped) return { code: mapped.code, message: mapped.message, retryable: mapped.retryable };
  if (e instanceof Error && e.name === "StepTimeoutError")
    return { code: "STEP_TIMEOUT", message: e.message, retryable: true };
  const message = e instanceof Error ? `${e.name}: ${e.message}`.slice(0, 300) : "Unexpected error";
  return { code: "UNEXPECTED_ERROR", message, retryable: true };
}

class StepTimeoutError extends Error {
  constructor(step: string, ms: number) {
    super(`Step "${step}" exceeded ${ms}ms`);
    this.name = "StepTimeoutError";
  }
}

async function withTimeout<T>(
  fn: (signal: AbortSignal) => Promise<T>,
  ms: number,
  step: string,
  parent?: AbortSignal,
): Promise<T> {
  const controller = new AbortController();
  const onAbort = () => controller.abort(parent?.reason);
  parent?.addEventListener("abort", onAbort);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      fn(controller.signal),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(new StepTimeoutError(step, ms));
        }, ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
    parent?.removeEventListener("abort", onAbort);
  }
}

/**
 * Executes a job this worker has claimed. Every state transition is conditional on
 * `lockedBy = workerId`, so a worker that lost its lease (e.g. paused past expiry) cannot
 * overwrite the work of whoever reclaimed the job.
 */
export async function runClaimedJob(
  db: Db,
  jobId: string,
  workerId: string,
  opts: RunOptions = {},
): Promise<RunOutcome> {
  const job = await db.agentJob.findUnique({
    where: { id: jobId },
    include: { steps: { where: { status: "SUCCEEDED" }, select: { sequence: true } } },
  });
  if (!job || job.lockedBy !== workerId || job.status !== "RUNNING") return "LOST_LEASE";
  const jlog = log.child({ jobId, type: job.type, attempt: job.attempts });
  const owned = { id: jobId, lockedBy: workerId, status: "RUNNING" as const };

  const finish = async (
    status: "SUCCEEDED" | "FAILED" | "CANCELLED",
    data: Prisma.AgentJobUpdateManyMutationInput,
  ) => {
    const { count } = await db.agentJob.updateMany({
      where: owned,
      data: { status, finishedAt: new Date(), lockedBy: null, lockedUntil: null, ...data },
    });
    return count === 1;
  };

  const handler = getJobHandler(job.type);
  if (!handler) {
    await finish("FAILED", {
      errorCode: "UNKNOWN_JOB_TYPE",
      errorMessage: `No handler for job type "${job.type}"`,
    });
    return "FAILED";
  }

  const parsed = handler.input.safeParse(job.input);
  if (!parsed.success) {
    await finish("FAILED", { errorCode: "INVALID_INPUT", errorMessage: "Job input failed validation" });
    return "FAILED";
  }
  const input = parsed.data;

  const failPermanently = async (c: Classified): Promise<RunOutcome> => {
    if (await finish("FAILED", { errorCode: c.code, errorMessage: c.message })) {
      await handler
        .onFinalFailure?.({ db, userId: job.userId, input, errorCode: c.code, errorMessage: c.message })
        .catch((e) => jlog.warn("onFinalFailure hook failed", { error: e }));
    }
    return "FAILED";
  };

  // Crash recovery: a job reclaimed after its lease expired too many times is abandoned.
  if (job.attempts > job.maxAttempts) {
    return failPermanently({
      code: "WORKER_CRASHED",
      message: "The job was interrupted repeatedly and was stopped",
      retryable: false,
    });
  }

  const cancel = async (reason: string): Promise<RunOutcome> => {
    if (await finish("CANCELLED", { errorCode: "CANCELLED", errorMessage: reason.slice(0, 300) })) {
      await handler.onCancelled?.({ db, userId: job.userId, input, reason }).catch(() => undefined);
    }
    return "CANCELLED";
  };

  // Heartbeat keeps the lease alive during long steps; losing it aborts the run.
  const leaseMs = opts.leaseMs ?? DEFAULT_LEASE_MS;
  const lost = new AbortController();
  const hb = setInterval(
    async () => {
      try {
        if (!(await heartbeat(db, jobId, workerId, leaseMs))) lost.abort("lease lost");
      } catch {
        /* transient DB error — the next beat retries */
      }
    },
    Math.max(1_000, Math.floor(leaseMs / 4)),
  );
  const signal = opts.signal ? AbortSignal.any([opts.signal, lost.signal]) : lost.signal;

  let state = { ...(job.checkpoint as JobState) };
  const done = new Set(job.steps.map((s) => s.sequence));

  try {
    for (const [sequence, step] of handler.steps.entries()) {
      if (done.has(sequence)) continue;

      const current = await db.agentJob.findUnique({
        where: { id: jobId },
        select: { lockedBy: true, status: true, cancelRequestedAt: true },
      });
      if (!current || current.lockedBy !== workerId || current.status !== "RUNNING") return "LOST_LEASE";
      if (current.cancelRequestedAt) return cancel("Cancelled by user");

      const outOfBudget = opts.deadline !== undefined && Date.now() > opts.deadline;
      if (outOfBudget || opts.signal?.aborted) {
        // Hand the job back without counting an attempt; progress is checkpointed.
        await db.agentJob.updateMany({
          where: owned,
          data: { status: "QUEUED", lockedBy: null, lockedUntil: null, attempts: { decrement: 1 } },
        });
        return "RELEASED";
      }

      const stepRow = await db.agentJobStep.create({
        data: { jobId, sequence, name: step.name, attempt: job.attempts, status: "RUNNING" },
      });
      try {
        const result = await withTimeout(
          (stepSignal) =>
            step.run({
              job: { id: jobId, userId: job.userId, type: job.type, attempt: job.attempts },
              input,
              state,
              db,
              log: jlog.child({ step: step.name }),
              signal: AbortSignal.any([signal, stepSignal]),
            }),
          step.timeoutMs ?? DEFAULT_STEP_TIMEOUT_MS,
          step.name,
          signal,
        );
        if (lost.signal.aborted) return "LOST_LEASE";
        state = { ...state, ...(result?.state ?? {}) };
        await db.$transaction([
          db.agentJobStep.update({
            where: { id: stepRow.id },
            data: {
              status: "SUCCEEDED",
              finishedAt: new Date(),
              output: (result?.output ?? undefined) as Prisma.InputJsonValue | undefined,
            },
          }),
          db.agentJob.updateMany({ where: owned, data: { checkpoint: state as Prisma.InputJsonValue } }),
        ]);
      } catch (e) {
        if (e instanceof JobCancelledError) {
          await db.agentJobStep.update({
            where: { id: stepRow.id },
            data: {
              status: "FAILED",
              finishedAt: new Date(),
              errorCode: "CANCELLED",
              errorMessage: e.message,
            },
          });
          return cancel(e.message);
        }
        if (lost.signal.aborted) return "LOST_LEASE";
        const c = classify(e);
        jlog.warn("job step failed", { step: step.name, code: c.code, retryable: c.retryable });
        await db.agentJobStep.update({
          where: { id: stepRow.id },
          data: { status: "FAILED", finishedAt: new Date(), errorCode: c.code, errorMessage: c.message },
        });
        if (!c.retryable || job.attempts >= job.maxAttempts) return failPermanently(c);
        await db.agentJob.updateMany({
          where: owned,
          data: {
            status: "QUEUED",
            lockedBy: null,
            lockedUntil: null,
            runAfter: new Date(Date.now() + backoffMs(job.attempts)),
            errorCode: c.code,
            errorMessage: c.message,
          },
        });
        return "RETRY_SCHEDULED";
      }
    }

    const output = handler.output
      ? handler.output(state as never)
      : (state.output as Record<string, unknown> | undefined);
    await finish("SUCCEEDED", {
      output: (output ?? {}) as Prisma.InputJsonValue,
      errorCode: null,
      errorMessage: null,
    });
    jlog.info("job succeeded");
    return "SUCCEEDED";
  } finally {
    clearInterval(hb);
  }
}
