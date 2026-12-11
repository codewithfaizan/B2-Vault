import "server-only";
import type { AnalyticsOverviewDto } from "@/contracts/assessments";
import type { DbOrTx } from "@/server/db/client";
import {
  addDays,
  dateRange,
  diffDays,
  formatDateOnly,
  parseDateOnly,
  todayInTimeZone,
} from "@/server/domain/dates";
import { WEAK_THRESHOLD } from "@/server/domain/mastery";
import { notFound } from "@/server/http/errors";
import { weakTopicIds } from "@/server/modules/planning/service";

const round3 = (n: number) => Math.round(n * 1000) / 1000;

/**
 * Progress overview for the dashboard/analytics screens. Uses only stored data (no AI). When no
 * exam is given, the nearest upcoming active exam is used.
 */
export async function getOverview(
  db: DbOrTx,
  userId: string,
  examId?: string,
  now = new Date(),
): Promise<AnalyticsOverviewDto> {
  const profile = await db.learnerProfile.findUnique({ where: { userId }, select: { timezone: true } });
  const tz = profile?.timezone ?? "UTC";
  const today = todayInTimeZone(tz, now);

  const exam = examId
    ? await db.exam.findFirst({ where: { id: examId, userId } })
    : await db.exam.findFirst({
        where: { userId, status: "ACTIVE", targetDate: { gte: parseDateOnly(today) } },
        orderBy: { targetDate: "asc" },
      });
  if (examId && !exam) throw notFound("Exam");

  // Study minutes over the last 7 days (completed sessions + tasks completed without a session).
  const weekStart = addDays(today, -6);
  const since = new Date(parseDateOnly(weekStart).getTime() - 36 * 3_600_000);
  const [sessions, doneTasks] = await Promise.all([
    db.studySession.findMany({
      where: { userId, status: "COMPLETED", startedAt: { gte: since }, ...(exam ? { examId: exam.id } : {}) },
      select: { startedAt: true, durationMinutes: true, taskId: true },
    }),
    db.studyTask.findMany({
      where: {
        userId,
        status: "DONE",
        completedAt: { gte: since },
        ...(exam ? { version: { plan: { examId: exam.id } } } : {}),
      },
      select: { id: true, completedAt: true, actualMinutes: true, plannedMinutes: true },
    }),
  ]);
  const byDay = new Map(dateRange(weekStart, today).map((d) => [d, 0]));
  const sessionTasks = new Set(sessions.map((s) => s.taskId).filter(Boolean));
  for (const s of sessions) {
    const d = todayInTimeZone(tz, s.startedAt);
    if (byDay.has(d)) byDay.set(d, byDay.get(d)! + (s.durationMinutes ?? 0));
  }
  for (const t of doneTasks) {
    if (sessionTasks.has(t.id) || !t.completedAt) continue;
    const d = todayInTimeZone(tz, t.completedAt);
    if (byDay.has(d)) byDay.set(d, byDay.get(d)! + (t.actualMinutes ?? t.plannedMinutes));
  }
  const studyMinutes = {
    last7Days: [...byDay.values()].reduce((a, b) => a + b, 0),
    byDay: [...byDay].map(([date, minutes]) => ({ date, minutes })),
  };

  const empty: AnalyticsOverviewDto = {
    today,
    exam: null,
    tasks: { today: 0, todayDone: 0, overdue: 0, planTotal: 0, planDone: 0, completionPct: 0 },
    studyMinutes,
    mastery: { average: 0, bySubject: [] },
    weakTopics: [],
    assessmentTrend: [],
  };
  if (!exam) return empty;

  const plan = await db.studyPlan.findUnique({
    where: { examId: exam.id },
    select: { activeVersionId: true },
  });
  const tasks = plan?.activeVersionId
    ? await db.studyTask.findMany({
        where: { versionId: plan.activeVersionId },
        select: { scheduledDate: true, status: true },
      })
    : [];
  const todayTasks = tasks.filter((t) => formatDateOnly(t.scheduledDate) === today);
  const planDone = tasks.filter((t) => t.status !== "PENDING").length;

  const [subjects, weakIds, assessments] = await Promise.all([
    db.subject.findMany({
      where: { examId: exam.id, userId },
      orderBy: [{ position: "asc" }, { name: "asc" }],
      select: {
        id: true,
        name: true,
        topics: {
          select: {
            id: true,
            title: true,
            mastery: true,
            masteryUpdatedAt: true,
            children: { select: { id: true } },
          },
        },
      },
    }),
    weakTopicIds(db, userId, exam.id),
    db.assessment.findMany({
      where: { userId, examId: exam.id, status: "EVALUATED", lastMaxScore: { gt: 0 } },
      orderBy: { submittedAt: "asc" },
      select: { id: true, title: true, submittedAt: true, lastScore: true, lastMaxScore: true },
      take: 50,
    }),
  ]);
  const leaves = subjects.flatMap((s) => s.topics.filter((t) => t.children.length === 0));
  const avg = (xs: number[]) => (xs.length ? round3(xs.reduce((a, b) => a + b, 0) / xs.length) : 0);
  const weak = new Set(weakIds);
  for (const t of leaves) if (t.masteryUpdatedAt && t.mastery < WEAK_THRESHOLD) weak.add(t.id);

  return {
    today,
    exam: {
      id: exam.id,
      name: exam.name,
      targetDate: formatDateOnly(exam.targetDate),
      daysRemaining: Math.max(0, diffDays(today, formatDateOnly(exam.targetDate))),
    },
    tasks: {
      today: todayTasks.length,
      todayDone: todayTasks.filter((t) => t.status === "DONE").length,
      overdue: tasks.filter((t) => t.status === "PENDING" && formatDateOnly(t.scheduledDate) < today).length,
      planTotal: tasks.length,
      planDone,
      completionPct: tasks.length ? Math.round((planDone / tasks.length) * 100) : 0,
    },
    studyMinutes,
    mastery: {
      average: avg(leaves.map((t) => t.mastery)),
      bySubject: subjects.map((s) => {
        const ls = s.topics.filter((t) => t.children.length === 0);
        return { subjectId: s.id, name: s.name, average: avg(ls.map((t) => t.mastery)), topics: ls.length };
      }),
    },
    weakTopics: leaves
      .filter((t) => weak.has(t.id))
      .sort((a, b) => a.mastery - b.mastery)
      .slice(0, 10)
      .map((t) => ({ topicId: t.id, title: t.title, mastery: t.mastery })),
    assessmentTrend: assessments.map((a) => ({
      assessmentId: a.id,
      title: a.title,
      submittedAt: a.submittedAt!.toISOString(),
      ratio: round3((a.lastScore ?? 0) / (a.lastMaxScore ?? 1)),
    })),
  };
}
