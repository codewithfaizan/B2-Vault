import type { AgentJob, Prisma } from "@/generated/prisma/client";
import type { Db, DbOrTx } from "@/server/db/client";
import { AppError, notFound } from "@/server/http/errors";

export const DEFAULT_LEASE_MS = 120_000;

export interface EnqueueArgs {
  userId: string;
  type: string;
  input: Record<string, unknown>;
  /** Unique per user. Re-enqueueing with the same key returns the existing job (idempotent). */
  idempotencyKey: string;
  maxAttempts?: number;
  runAfter?: Date;
}

/**
 * Idempotent enqueue. Uses INSERT … ON CONFLICT DO NOTHING (createMany skipDuplicates), which is
 * safe inside an enclosing transaction (a caught unique violation would abort the transaction).
 */
export async function enqueueJob(
  db: DbOrTx,
  args: EnqueueArgs,
): Promise<{ job: AgentJob; created: boolean }> {
  const { count } = await db.agentJob.createMany({
    data: [
      {
        userId: args.userId,
        type: args.type,
        input: args.input as Prisma.InputJsonValue,
        idempotencyKey: args.idempotencyKey,
        maxAttempts: args.maxAttempts ?? 3,
        runAfter: args.runAfter ?? new Date(),
      },
    ],
    skipDuplicates: true,
  });
  const job = await db.agentJob.findUniqueOrThrow({
    where: { userId_idempotencyKey: { userId: args.userId, idempotencyKey: args.idempotencyKey } },
  });
  return { job, created: count === 1 };
}

/**
 * Atomically claims the next runnable job: queued and due, or running with an expired lease
 * (crash recovery). SKIP LOCKED lets many workers/drains run concurrently without double-claiming.
 */
export async function claimNextJob(
  db: Db,
  workerId: string,
  opts: { leaseMs?: number; jobId?: string; types?: string[] } = {},
): Promise<string | null> {
  const leaseSecs = (opts.leaseMs ?? DEFAULT_LEASE_MS) / 1000;
  const jobId = opts.jobId ?? null;
  const types = opts.types && opts.types.length ? opts.types : null;
  const rows = await db.$queryRaw<Array<{ id: string }>>`
    UPDATE "AgentJob" SET
      status = 'RUNNING',
      "lockedBy" = ${workerId},
      "lockedUntil" = now() + make_interval(secs => ${leaseSecs}::double precision),
      attempts = attempts + 1,
      "startedAt" = COALESCE("startedAt", now()),
      "updatedAt" = now()
    WHERE id = (
      SELECT id FROM "AgentJob"
      WHERE ((status = 'QUEUED' AND "runAfter" <= now()) OR (status = 'RUNNING' AND "lockedUntil" < now()))
        AND (${jobId}::text IS NULL OR id = ${jobId}::text)
        AND (${types}::text[] IS NULL OR type = ANY(${types}::text[]))
      ORDER BY "runAfter" ASC, "createdAt" ASC
      FOR UPDATE SKIP LOCKED
      LIMIT 1
    )
    RETURNING id`;
  return rows[0]?.id ?? null;
}

/** Extends the lease if this worker still owns the job. Returns false if ownership was lost. */
export async function heartbeat(
  db: Db,
  jobId: string,
  workerId: string,
  leaseMs = DEFAULT_LEASE_MS,
): Promise<boolean> {
  const { count } = await db.agentJob.updateMany({
    where: { id: jobId, lockedBy: workerId, status: "RUNNING" },
    data: { lockedUntil: new Date(Date.now() + leaseMs) },
  });
  return count === 1;
}

export function backoffMs(attempt: number): number {
  return Math.min(5_000 * 2 ** Math.max(0, attempt - 1), 10 * 60_000);
}

/** User-facing: request cancellation. Queued jobs cancel immediately; running jobs stop between steps. */
export async function requestCancel(db: Db, userId: string, jobId: string): Promise<AgentJob> {
  const job = await db.agentJob.findFirst({ where: { id: jobId, userId } });
  if (!job) throw notFound("Job");
  if (job.status === "QUEUED") {
    const { count } = await db.agentJob.updateMany({
      where: { id: jobId, status: "QUEUED" },
      data: {
        status: "CANCELLED",
        cancelRequestedAt: new Date(),
        finishedAt: new Date(),
        errorCode: "CANCELLED_BY_USER",
      },
    });
    if (count === 1) return db.agentJob.findUniqueOrThrow({ where: { id: jobId } });
  }
  if (job.status === "RUNNING" || job.status === "QUEUED") {
    return db.agentJob.update({ where: { id: jobId }, data: { cancelRequestedAt: new Date() } });
  }
  return job; // already terminal — idempotent
}

/** User-facing: retry a failed or cancelled job from its last checkpoint. */
export async function retryJob(db: Db, userId: string, jobId: string): Promise<AgentJob> {
  const job = await db.agentJob.findFirst({ where: { id: jobId, userId } });
  if (!job) throw notFound("Job");
  if (job.status !== "FAILED" && job.status !== "CANCELLED") {
    throw new AppError(
      "INVALID_STATE",
      `Only failed or cancelled jobs can be retried (job is ${job.status})`,
    );
  }
  // Attempt numbers stay monotonic (step rows are unique per attempt); the retry grants a fresh budget.
  const budget = Math.max(1, Math.min(job.maxAttempts, 10));
  return db.agentJob.update({
    where: { id: jobId },
    data: {
      status: "QUEUED",
      maxAttempts: job.attempts + budget,
      runAfter: new Date(),
      lockedBy: null,
      lockedUntil: null,
      cancelRequestedAt: null,
      errorCode: null,
      errorMessage: null,
      finishedAt: null,
    },
  });
}
