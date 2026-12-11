import "server-only";
import { createHash } from "node:crypto";
import type { AgentRunDto, AgentWorkflowDto, StartAgentRunInput } from "@/contracts/agent";
import type { AgentJob } from "@/generated/prisma/client";
import { describeTools } from "@/server/agent/tools";
import { WORKFLOWS, type WorkflowName } from "@/server/agent/workflows";
import { requireAiConsent } from "@/server/ai/gateway";
import type { Db, DbOrTx } from "@/server/db/client";
import { canonicalJson } from "@/server/domain/canonical";
import { notFound } from "@/server/http/errors";
import { enforceRateLimit } from "@/server/http/rate-limit";
import { scheduleDrain } from "@/server/jobs/schedule";
import { enqueueJob } from "@/server/jobs/queue";
import { audit } from "@/server/modules/audit/service";
import { requireExam } from "@/server/modules/exams/service";
import { toJobDto } from "@/server/modules/jobs/service";

const workflowOf = (type: string): WorkflowName | null =>
  (Object.entries(WORKFLOWS).find(([, w]) => w.type === type)?.[0] as WorkflowName | undefined) ?? null;

export function listWorkflows(): AgentWorkflowDto[] {
  const tools = describeTools();
  return Object.entries(WORKFLOWS).map(([name, w]) => ({
    name: name as WorkflowName,
    type: w.type,
    title: w.title,
    description: w.description,
    tools: tools.filter((t) => (w.tools as readonly string[]).includes(t.name)),
  }));
}

function toRunDto(job: AgentJob): AgentRunDto {
  return { ...toJobDto(job), workflow: workflowOf(job.type) };
}

/**
 * Starts an agent workflow as a persistent background job. An identical run that is still queued
 * or running is returned instead of starting a duplicate. Opting into AI requires consent.
 */
export async function startRun(
  db: Db,
  userId: string,
  input: StartAgentRunInput,
): Promise<{ run: AgentRunDto; created: boolean }> {
  await requireExam(db, userId, input.examId);
  await enforceRateLimit(db, userId, "agent.run.start");
  if (input.workflow === "topic_notes") {
    const t = await db.syllabusTopic.count({ where: { id: input.topicId, examId: input.examId, userId } });
    if (!t) throw notFound("Topic");
  }
  if ("useAi" in input && input.useAi) await requireAiConsent(db, userId);

  const { workflow, ...jobInput } = input;
  const type = WORKFLOWS[workflow].type;
  const fingerprint = createHash("sha256")
    .update(canonicalJson({ type, jobInput }))
    .digest("hex")
    .slice(0, 24);
  const active = await db.agentJob.findFirst({
    where: {
      userId,
      type,
      status: { in: ["QUEUED", "RUNNING"] },
      idempotencyKey: { startsWith: `${fingerprint}:` },
    },
  });
  if (active) return { run: toRunDto(active), created: false };

  const { job, created } = await enqueueJob(db, {
    userId,
    type,
    input: jobInput,
    idempotencyKey: `${fingerprint}:${Date.now()}`,
    maxAttempts: 3,
  });
  await audit(db, {
    userId,
    action: "agent.run.start",
    resourceType: "AgentJob",
    resourceId: job.id,
    metadata: { workflow, useAi: "useAi" in input ? input.useAi : false },
  });
  // Serverless (JOBS_MODE=inline): start right after the response; worker mode: no-op.
  scheduleDrain({ jobId: job.id });
  return { run: toRunDto(job), created };
}

export async function listRuns(db: DbOrTx, userId: string, limit = 30): Promise<AgentRunDto[]> {
  const jobs = await db.agentJob.findMany({
    where: { userId, type: { startsWith: "agent." } },
    orderBy: { createdAt: "desc" },
    take: limit,
  });
  return jobs.map(toRunDto);
}
