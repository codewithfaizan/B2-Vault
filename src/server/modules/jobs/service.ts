import type { JobDto } from "@/contracts/jobs";
import type { AgentJob, AgentJobStep, JobStatus } from "@/generated/prisma/client";
import type { DbOrTx } from "@/server/db/client";
import { notFound } from "@/server/http/errors";
import { getJobHandler } from "@/server/jobs/registry";
import "@/server/jobs/handlers";

export function toJobDto(job: AgentJob & { steps?: AgentJobStep[] }, completedSteps?: number): JobDto {
  const total = getJobHandler(job.type)?.steps.length ?? 0;
  const done = completedSteps ?? job.steps?.filter((s) => s.status === "SUCCEEDED").length ?? 0;
  return {
    id: job.id,
    type: job.type,
    status: job.status,
    attempts: job.attempts,
    maxAttempts: job.maxAttempts,
    errorCode: job.errorCode,
    errorMessage: job.errorMessage,
    cancelRequested: job.cancelRequestedAt !== null,
    progress: { completedSteps: job.status === "SUCCEEDED" ? total : done, totalSteps: total },
    input: job.input,
    output: job.output,
    createdAt: job.createdAt.toISOString(),
    startedAt: job.startedAt?.toISOString() ?? null,
    finishedAt: job.finishedAt?.toISOString() ?? null,
    runAfter: job.runAfter.toISOString(),
    steps: job.steps
      ?.sort((a, b) => a.sequence - b.sequence || a.attempt - b.attempt)
      .map((s) => ({
        sequence: s.sequence,
        name: s.name,
        attempt: s.attempt,
        status: s.status,
        errorCode: s.errorCode,
        errorMessage: s.errorMessage,
        output: s.output,
        startedAt: s.startedAt.toISOString(),
        finishedAt: s.finishedAt?.toISOString() ?? null,
      })),
  };
}

export async function listJobs(
  db: DbOrTx,
  userId: string,
  opts: { status?: JobStatus; type?: string; limit: number },
): Promise<JobDto[]> {
  const jobs = await db.agentJob.findMany({
    where: {
      userId,
      ...(opts.status ? { status: opts.status } : {}),
      ...(opts.type ? { type: opts.type } : {}),
    },
    orderBy: { createdAt: "desc" },
    take: opts.limit,
    include: { steps: { select: { sequence: true, status: true } } },
  });
  return jobs.map((j) =>
    toJobDto(
      { ...j, steps: undefined },
      new Set(j.steps.filter((s) => s.status === "SUCCEEDED").map((s) => s.sequence)).size,
    ),
  );
}

export async function getJob(db: DbOrTx, userId: string, jobId: string): Promise<JobDto> {
  const job = await db.agentJob.findFirst({ where: { id: jobId, userId }, include: { steps: true } });
  if (!job) throw notFound("Job");
  const completed = new Set(job.steps.filter((s) => s.status === "SUCCEEDED").map((s) => s.sequence)).size;
  return toJobDto(job, completed);
}
