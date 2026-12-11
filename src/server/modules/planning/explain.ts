import "server-only";
import type { PlanVersionDetailDto, PlanWarningDto } from "@/contracts/planning";
import { runAiTask } from "@/server/ai/gateway";
import { planExplainTask } from "@/server/ai/tasks/plan-explain";
import type { Db } from "@/server/db/client";
import { diffDays, formatDateOnly } from "@/server/domain/dates";
import type { Logger } from "@/server/observability/logger";
import { userToday } from "@/server/modules/exams/service";
import { getPlanVersion, requireVersionWithTopics } from "./service";

/**
 * User-initiated AI explanation of a plan version. The planner's output is never modified: the
 * explanation is stored as advisory text on the version.
 */
export async function explainPlanVersion(
  db: Db,
  userId: string,
  versionId: string,
  opts: { signal?: AbortSignal; log?: Logger; regenerate?: boolean } = {},
): Promise<PlanVersionDetailDto> {
  const v = await requireVersionWithTopics(db, userId, versionId);
  if (v.aiExplanation && !opts.regenerate) return getPlanVersion(db, userId, versionId);

  const minutes = new Map<string, number>();
  for (const t of v.tasks)
    if (t.topicId) minutes.set(t.topicId, (minutes.get(t.topicId) ?? 0) + t.plannedMinutes);
  const ids = [...new Set([...minutes.keys(), ...v.unscheduledTopicIds])];
  const topics = await db.syllabusTopic.findMany({
    where: { id: { in: ids }, userId },
    include: { subject: { select: { name: true } } },
    orderBy: [{ mastery: "asc" }, { title: "asc" }],
    take: 80,
  });
  const refs = topics.map((t, i) => ({ ref: `T${i + 1}`, topic: t }));
  const today = await userToday(db, userId);
  const warnings = (v.warnings as unknown as PlanWarningDto[]) ?? [];

  const r = await runAiTask(
    planExplainTask,
    {
      examName: v.plan.exam.name,
      daysLeft: diffDays(today, formatDateOnly(v.targetDate)),
      feasibility: v.feasibility,
      summary: v.summary,
      warnings: warnings.map((w) => w.message).slice(0, 10),
      topics: refs.map(({ ref, topic }) => ({
        ref,
        title: topic.title,
        subject: topic.subject.name,
        masteryPercent: Math.round(topic.mastery * 100),
        plannedMinutes: minutes.get(topic.id) ?? 0,
        scheduled: !v.unscheduledTopicIds.includes(topic.id),
      })),
    },
    { db, userId, signal: opts.signal, log: opts.log },
  );
  const titleOf = new Map(refs.map(({ ref, topic }) => [ref, topic.title]));
  const text = [
    r.output.overview.trim(),
    ...r.output.focus.map((f) => `- **${titleOf.get(f.topic)}**: ${f.advice.trim()}`),
  ].join("\n\n");
  await db.studyPlanVersion.update({
    where: { id: versionId },
    data: { aiExplanation: text.slice(0, 6000) },
  });
  return getPlanVersion(db, userId, versionId);
}
