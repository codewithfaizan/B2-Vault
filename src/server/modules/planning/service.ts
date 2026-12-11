import { createHash } from "node:crypto";
import type {
  AgendaDto,
  GeneratePlanResultDto,
  ListTasksQuery,
  PlanDto,
  PlanVersionDetailDto,
  PlanVersionDto,
  PlanWarningDto,
  StudyTaskDto,
  UpdateTaskInput,
} from "@/contracts/planning";
import type { Exam, PlanVersionReason, Prisma, StudyPlanVersion, StudyTask } from "@/generated/prisma/client";
import type { Db, DbOrTx } from "@/server/db/client";
import { canonicalJson } from "@/server/domain/canonical";
import { diffDays, formatDateOnly, parseDateOnly } from "@/server/domain/dates";
import { generatePlan, PLANNER_VERSION, type PlannerInput, type PlannerTopic } from "@/server/domain/planner";
import { AppError, notFound } from "@/server/http/errors";
import { audit } from "@/server/modules/audit/service";
import { requireExam, userToday } from "@/server/modules/exams/service";

type TaskRow = StudyTask & { topic: { title: string } | null };
type VersionRow = StudyPlanVersion & { plan: { examId: string; activeVersionId: string | null } };

export function toTaskDto(t: TaskRow, examId: string, examName?: string): StudyTaskDto {
  return {
    id: t.id,
    versionId: t.versionId,
    examId,
    ...(examName !== undefined ? { examName } : {}),
    topicId: t.topicId,
    topicTitle: t.topic?.title ?? null,
    scheduledDate: formatDateOnly(t.scheduledDate),
    kind: t.kind,
    plannedMinutes: t.plannedMinutes,
    position: t.position,
    title: t.title,
    rationale: t.rationale,
    status: t.status,
    completedAt: t.completedAt?.toISOString() ?? null,
    actualMinutes: t.actualMinutes,
  };
}

function toVersionDto(v: VersionRow, counts: { taskCount: number; doneCount: number }): PlanVersionDto {
  return {
    id: v.id,
    planId: v.planId,
    examId: v.plan.examId,
    versionNumber: v.versionNumber,
    reason: v.reason,
    isActive: v.plan.activeVersionId === v.id,
    plannerVersion: v.plannerVersion,
    startDate: formatDateOnly(v.startDate),
    targetDate: formatDateOnly(v.targetDate),
    feasibility: v.feasibility,
    requiredMinutes: v.requiredMinutes,
    availableMinutes: v.availableMinutes,
    scheduledMinutes: v.scheduledMinutes,
    summary: v.summary,
    warnings: (v.warnings as unknown as PlanWarningDto[]) ?? [],
    unscheduledTopicIds: v.unscheduledTopicIds,
    aiExplanation: v.aiExplanation,
    createdAt: v.createdAt.toISOString(),
    ...counts,
  };
}

const versionInclude = { plan: { select: { examId: true, activeVersionId: true } } } as const;

async function versionDetail(db: DbOrTx, userId: string, versionId: string): Promise<PlanVersionDetailDto> {
  const v = await db.studyPlanVersion.findFirst({
    where: { id: versionId, userId },
    include: versionInclude,
  });
  if (!v) throw notFound("Plan version");
  const tasks = await db.studyTask.findMany({
    where: { versionId },
    include: { topic: { select: { title: true } } },
    orderBy: { position: "asc" },
  });
  const doneCount = tasks.filter((t) => t.status === "DONE").length;
  return {
    ...toVersionDto(v, { taskCount: tasks.length, doneCount }),
    tasks: tasks.map((t) => toTaskDto(t, v.plan.examId)),
  };
}

/** Topics in a stable order: subject position, then depth-first through the topic tree. */
async function orderedTopics(db: DbOrTx, userId: string, examId: string): Promise<PlannerTopic[]> {
  const [subjects, topics] = await Promise.all([
    db.subject.findMany({ where: { examId, userId }, orderBy: [{ position: "asc" }, { name: "asc" }] }),
    db.syllabusTopic.findMany({
      where: { examId, userId },
      orderBy: [{ position: "asc" }, { title: "asc" }],
    }),
  ]);
  const byParent = new Map<string, typeof topics>();
  for (const t of topics) {
    const key = `${t.subjectId}:${t.parentId ?? ""}`;
    byParent.set(key, [...(byParent.get(key) ?? []), t]);
  }
  const out: PlannerTopic[] = [];
  for (const s of subjects) {
    const walk = (parentId: string | null) => {
      for (const t of byParent.get(`${s.id}:${parentId ?? ""}`) ?? []) {
        out.push({
          id: t.id,
          title: t.title,
          subjectId: s.id,
          subjectName: s.name,
          parentId: t.parentId,
          estimatedMinutes: t.estimatedMinutes,
          difficulty: t.difficulty,
          mastery: Math.round(t.mastery * 1000) / 1000,
          weight: t.officialWeight ?? s.officialWeight ?? null,
        });
        walk(t.id);
      }
    };
    walk(null);
  }
  return out;
}

/**
 * Weak topics: assessed topics whose mastery is below 50%, or whose latest assessment result
 * dropped mastery by ≥ 10 points (regression).
 */
export async function weakTopicIds(db: DbOrTx, userId: string, examId: string): Promise<string[]> {
  const records = await db.progressRecord.findMany({
    where: { userId, examId, source: "ASSESSMENT" },
    orderBy: { createdAt: "desc" },
    select: { topicId: true, masteryBefore: true, masteryAfter: true, topic: { select: { mastery: true } } },
  });
  const latest = new Map<string, (typeof records)[number]>();
  for (const r of records) if (!latest.has(r.topicId)) latest.set(r.topicId, r);
  return [...latest.values()]
    .filter((r) => r.topic.mastery < 0.5 || r.masteryBefore - r.masteryAfter >= 0.1)
    .map((r) => r.topicId)
    .sort();
}

export async function buildPlannerInput(
  db: DbOrTx,
  userId: string,
  exam: Exam,
  today: string,
): Promise<PlannerInput> {
  const [profile, topics, prereqs, doneTasks, sessions, weak] = await Promise.all([
    db.learnerProfile.findUnique({ where: { userId } }),
    orderedTopics(db, userId, exam.id),
    db.topicPrerequisite.findMany({
      where: { userId, topic: { examId: exam.id } },
      select: { topicId: true, prerequisiteId: true },
      orderBy: [{ topicId: "asc" }, { prerequisiteId: "asc" }],
    }),
    db.studyTask.findMany({
      where: {
        userId,
        kind: "LEARN",
        status: "DONE",
        topicId: { not: null },
        version: { plan: { examId: exam.id } },
      },
      select: { topicId: true, plannedMinutes: true, actualMinutes: true },
    }),
    db.studySession.findMany({
      where: { userId, examId: exam.id, status: "COMPLETED", taskId: null, topicId: { not: null } },
      select: { topicId: true, durationMinutes: true },
    }),
    weakTopicIds(db, userId, exam.id),
  ]);
  const learned: Record<string, number> = {};
  for (const t of doneTasks)
    learned[t.topicId!] = (learned[t.topicId!] ?? 0) + (t.actualMinutes ?? t.plannedMinutes);
  for (const s of sessions) learned[s.topicId!] = (learned[s.topicId!] ?? 0) + (s.durationMinutes ?? 0);
  const weekdayMinutes =
    exam.weekdayMinutes.length === 7
      ? exam.weekdayMinutes
      : (profile?.weekdayMinutes ?? [60, 90, 90, 90, 90, 90, 60]);
  return {
    startDate: today,
    targetDate: formatDateOnly(exam.targetDate),
    weekdayMinutes,
    sessionMinutes: profile?.preferredSessionMinutes ?? 45,
    topics,
    prerequisites: prereqs,
    learnedMinutes: Object.fromEntries(Object.entries(learned).sort(([a], [b]) => a.localeCompare(b))),
    weakTopicIds: weak,
  };
}

export function planInputHash(input: PlannerInput): string {
  return createHash("sha256")
    .update(`${PLANNER_VERSION}\n${canonicalJson(input)}`)
    .digest("hex");
}

/**
 * Creates a new immutable plan version from the current state (or returns the identical existing
 * one). Runs under a row lock on the exam so concurrent generations cannot race on version numbers.
 */
export async function generatePlanVersion(
  db: Db,
  userId: string,
  examId: string,
  opts: { reason?: PlanVersionReason; activate?: boolean } = {},
): Promise<GeneratePlanResultDto> {
  const today = await userToday(db, userId);
  const { versionId, created } = await db.$transaction(
    async (tx) => {
      const locked = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM "Exam" WHERE id = ${examId} AND "userId" = ${userId} FOR UPDATE`;
      if (!locked.length) throw notFound("Exam");
      const exam = await requireExam(tx, userId, examId);
      const input = await buildPlannerInput(tx, userId, exam, today);
      const inputHash = planInputHash(input);
      const plan = await tx.studyPlan.upsert({
        where: { examId },
        create: { userId, examId },
        update: {},
      });
      const existing = await tx.studyPlanVersion.findUnique({
        where: { planId_inputHash: { planId: plan.id, inputHash } },
      });
      if (existing) {
        if (opts.activate && plan.activeVersionId !== existing.id) {
          await tx.studyPlan.update({ where: { id: plan.id }, data: { activeVersionId: existing.id } });
        }
        return { versionId: existing.id, created: false };
      }

      const result = generatePlan(input);
      const max = await tx.studyPlanVersion.aggregate({
        where: { planId: plan.id },
        _max: { versionNumber: true },
      });
      const versionNumber = (max._max.versionNumber ?? 0) + 1;
      const reason: PlanVersionReason = opts.reason ?? (versionNumber === 1 ? "INITIAL" : "REGENERATED");
      const version = await tx.studyPlanVersion.create({
        data: {
          planId: plan.id,
          userId,
          versionNumber,
          reason,
          inputHash,
          plannerVersion: result.plannerVersion,
          startDate: parseDateOnly(input.startDate),
          targetDate: parseDateOnly(input.targetDate),
          feasibility: result.feasibility,
          requiredMinutes: result.requiredMinutes,
          availableMinutes: result.availableMinutes,
          scheduledMinutes: result.scheduledMinutes,
          summary: result.summary,
          warnings: result.warnings as unknown as Prisma.InputJsonValue,
          unscheduledTopicIds: result.unscheduledTopicIds,
          inputSnapshot: JSON.parse(canonicalJson(input)) as Prisma.InputJsonValue,
        },
      });
      if (result.tasks.length) {
        await tx.studyTask.createMany({
          data: result.tasks.map((t) => ({
            versionId: version.id,
            userId,
            topicId: t.topicId,
            scheduledDate: parseDateOnly(t.date),
            kind: t.kind,
            plannedMinutes: t.minutes,
            position: t.position,
            title: t.title.slice(0, 300),
            rationale: t.rationale,
          })),
        });
      }
      const activate = opts.activate ?? !plan.activeVersionId;
      if (activate)
        await tx.studyPlan.update({ where: { id: plan.id }, data: { activeVersionId: version.id } });
      await audit(tx, {
        userId,
        action: "plan.version.create",
        resourceType: "StudyPlanVersion",
        resourceId: version.id,
        metadata: { examId, versionNumber, reason, feasibility: result.feasibility, activated: activate },
      });
      return { versionId: version.id, created: true };
    },
    { timeout: 30_000 },
  );
  return { version: await versionDetail(db, userId, versionId), created };
}

export async function getPlan(db: DbOrTx, userId: string, examId: string): Promise<PlanDto> {
  await requireExam(db, userId, examId);
  const plan = await db.studyPlan.findUnique({ where: { examId } });
  if (!plan) return { examId, planId: null, activeVersion: null, versions: [] };
  const versions = await db.studyPlanVersion.findMany({
    where: { planId: plan.id, userId },
    include: versionInclude,
    orderBy: { versionNumber: "desc" },
  });
  const counts = await db.studyTask.groupBy({
    by: ["versionId", "status"],
    where: { versionId: { in: versions.map((v) => v.id) } },
    _count: { _all: true },
  });
  const countFor = (id: string) => {
    const rows = counts.filter((c) => c.versionId === id);
    return {
      taskCount: rows.reduce((a, r) => a + r._count._all, 0),
      doneCount: rows.filter((r) => r.status === "DONE").reduce((a, r) => a + r._count._all, 0),
    };
  };
  return {
    examId,
    planId: plan.id,
    activeVersion: plan.activeVersionId ? await versionDetail(db, userId, plan.activeVersionId) : null,
    versions: versions.map((v) => toVersionDto(v, countFor(v.id))),
  };
}

export async function getPlanVersion(
  db: DbOrTx,
  userId: string,
  versionId: string,
): Promise<PlanVersionDetailDto> {
  return versionDetail(db, userId, versionId);
}

export async function activateVersion(
  db: Db,
  userId: string,
  versionId: string,
): Promise<PlanVersionDetailDto> {
  const v = await db.studyPlanVersion.findFirst({ where: { id: versionId, userId } });
  if (!v) throw notFound("Plan version");
  await db.$transaction(async (tx) => {
    await tx.studyPlan.update({ where: { id: v.planId }, data: { activeVersionId: v.id } });
    await audit(tx, {
      userId,
      action: "plan.version.activate",
      resourceType: "StudyPlanVersion",
      resourceId: v.id,
    });
  });
  return versionDetail(db, userId, versionId);
}

/** Re-plans from today using current mastery, completed work and weak topics, and activates it. */
export async function adaptPlan(
  db: Db,
  userId: string,
  examId: string,
  reason: PlanVersionReason = "ADAPTED",
): Promise<GeneratePlanResultDto> {
  const plan = await db.studyPlan.findUnique({ where: { examId }, select: { userId: true } });
  return generatePlanVersion(db, userId, examId, {
    reason: plan && plan.userId === userId ? reason : "INITIAL",
    activate: true,
  });
}

/** After an exam date change, re-plan only if a plan already exists. */
export async function onExamDateChanged(db: Db, userId: string, examId: string): Promise<void> {
  const plan = await db.studyPlan.findFirst({ where: { examId, userId, activeVersionId: { not: null } } });
  if (plan) await adaptPlan(db, userId, examId, "DATE_CHANGED");
}

export async function updateTask(
  db: Db,
  userId: string,
  taskId: string,
  input: UpdateTaskInput,
): Promise<StudyTaskDto> {
  const task = await db.studyTask.findFirst({
    where: { id: taskId, userId },
    include: { version: { select: { plan: { select: { examId: true } } } } },
  });
  if (!task) throw notFound("Task");
  if (
    task.status !== input.status ||
    (input.actualMinutes !== undefined && input.actualMinutes !== task.actualMinutes)
  ) {
    await db.studyTask.update({
      where: { id: taskId },
      data: {
        status: input.status,
        completedAt: input.status === "DONE" ? (task.completedAt ?? new Date()) : null,
        actualMinutes:
          input.status === "DONE" ? (input.actualMinutes ?? task.actualMinutes ?? task.plannedMinutes) : null,
      },
    });
  }
  const updated = await db.studyTask.findUniqueOrThrow({
    where: { id: taskId },
    include: { topic: { select: { title: true } } },
  });
  return toTaskDto(updated, task.version.plan.examId);
}

/** Tasks from active plan versions of active exams (dashboard / agenda). */
export async function listTasks(db: DbOrTx, userId: string, q: ListTasksQuery): Promise<AgendaDto> {
  const today = await userToday(db, userId);
  const from = q.from ?? today;
  const to = q.to ?? from;
  if (diffDays(from, to) < 0) throw new AppError("VALIDATION_ERROR", "`to` must not be before `from`");
  if (diffDays(from, to) > 120) throw new AppError("VALIDATION_ERROR", "Date range is limited to 120 days");
  const version = {
    activeFor: { isNot: null },
    plan: { userId, exam: { status: "ACTIVE" as const, ...(q.examId ? { id: q.examId } : {}) } },
  };
  const inRange: Prisma.StudyTaskWhereInput = {
    scheduledDate: { gte: parseDateOnly(from), lte: parseDateOnly(to) },
    ...(q.status ? { status: q.status } : {}),
  };
  const overdue: Prisma.StudyTaskWhereInput = {
    scheduledDate: { lt: parseDateOnly(from) },
    status: "PENDING",
  };
  const tasks = await db.studyTask.findMany({
    where: { userId, version, OR: q.includeOverdue === "true" ? [inRange, overdue] : [inRange] },
    include: {
      topic: { select: { title: true } },
      version: { select: { plan: { select: { examId: true, exam: { select: { name: true } } } } } },
    },
    orderBy: [{ scheduledDate: "asc" }, { position: "asc" }],
    take: 1000,
  });
  return {
    today,
    tasks: tasks.map((t) => toTaskDto(t, t.version.plan.examId, t.version.plan.exam.name)),
  };
}

export async function requireVersionWithTopics(db: DbOrTx, userId: string, versionId: string) {
  const v = await db.studyPlanVersion.findFirst({
    where: { id: versionId, userId },
    include: {
      plan: { include: { exam: true } },
      tasks: { select: { topicId: true, plannedMinutes: true } },
    },
  });
  if (!v) throw notFound("Plan version");
  return v;
}

export function versionTopicIds(v: VersionRow & { tasks: Array<{ topicId: string | null }> }): string[] {
  return [
    ...new Set([...v.tasks.map((t) => t.topicId).filter((x): x is string => !!x), ...v.unscheduledTopicIds]),
  ];
}
