import type { FinishSessionInput, StartSessionInput, StudySessionDto } from "@/contracts/study";
import type { StudySession } from "@/generated/prisma/client";
import type { Db, DbOrTx } from "@/server/db/client";
import { AppError, notFound } from "@/server/http/errors";

export function toSessionDto(s: StudySession): StudySessionDto {
  return {
    id: s.id,
    examId: s.examId,
    topicId: s.topicId,
    taskId: s.taskId,
    status: s.status,
    startedAt: s.startedAt.toISOString(),
    endedAt: s.endedAt?.toISOString() ?? null,
    durationMinutes: s.durationMinutes,
    focusRating: s.focusRating,
    notes: s.notes,
  };
}

/** Hook for modules that react to completed sessions (mastery, roadmap tasks). */
export type SessionCompletedHook = (tx: DbOrTx, session: StudySession) => Promise<void>;
const completedHooks: SessionCompletedHook[] = [];
export function onSessionCompleted(hook: SessionCompletedHook): void {
  completedHooks.push(hook);
}

export async function startSession(
  db: Db,
  userId: string,
  input: StartSessionInput,
): Promise<StudySessionDto> {
  let examId = input.examId ?? null;
  let topicId = input.topicId ?? null;
  if (input.taskId) {
    const task = await db.studyTask.findFirst({
      where: { id: input.taskId, userId },
      select: { topicId: true, version: { select: { plan: { select: { examId: true } } } } },
    });
    if (!task) throw notFound("Task");
    topicId ??= task.topicId;
    examId ??= task.version.plan.examId;
  }
  if (topicId) {
    const topic = await db.syllabusTopic.findFirst({
      where: { id: topicId, userId },
      select: { examId: true },
    });
    if (!topic) throw notFound("Topic");
    if (examId && examId !== topic.examId)
      throw new AppError("VALIDATION_ERROR", "Topic does not belong to this exam");
    examId = topic.examId;
  }
  if (examId && !(await db.exam.findFirst({ where: { id: examId, userId }, select: { id: true } }))) {
    throw notFound("Exam");
  }

  const active = await db.studySession.findFirst({
    where: { userId, status: "ACTIVE" },
    select: { id: true },
  });
  if (active) {
    throw new AppError("INVALID_STATE", "Finish or abandon your active study session first", {
      activeSessionId: active.id,
    });
  }
  const session = await db.studySession.create({
    data: { userId, examId, topicId, taskId: input.taskId ?? null },
  });
  return toSessionDto(session);
}

/**
 * Completes or abandons an active session. Idempotent for repeated identical requests
 * (double-click / retry): finishing an already-finished session with the same action
 * returns it unchanged. The conditional update makes concurrent finishes safe.
 */
export async function finishSession(
  db: Db,
  userId: string,
  sessionId: string,
  input: FinishSessionInput,
): Promise<StudySessionDto> {
  return db.$transaction(async (tx) => {
    const session = await tx.studySession.findFirst({ where: { id: sessionId, userId } });
    if (!session) throw notFound("Study session");
    const target = input.action === "complete" ? "COMPLETED" : "ABANDONED";
    if (session.status !== "ACTIVE") {
      if (session.status === target) return toSessionDto(session);
      throw new AppError("INVALID_STATE", `Session is already ${session.status.toLowerCase()}`);
    }
    const endedAt = new Date();
    const computed = Math.min(
      1440,
      Math.max(0, Math.round((endedAt.getTime() - session.startedAt.getTime()) / 60_000)),
    );
    const { count } = await tx.studySession.updateMany({
      where: { id: sessionId, userId, status: "ACTIVE" },
      data: {
        status: target,
        endedAt,
        durationMinutes: input.durationMinutes ?? computed,
        focusRating: input.focusRating,
        notes: input.notes,
      },
    });
    const updated = await tx.studySession.findUniqueOrThrow({ where: { id: sessionId } });
    if (count === 0) {
      // Lost a race with a concurrent finish; behave idempotently.
      if (updated.status === target) return toSessionDto(updated);
      throw new AppError("INVALID_STATE", `Session is already ${updated.status.toLowerCase()}`);
    }
    if (target === "COMPLETED") {
      if (updated.taskId) {
        await tx.studyTask.updateMany({
          where: { id: updated.taskId, userId, status: "PENDING" },
          data: { status: "DONE", completedAt: endedAt, actualMinutes: updated.durationMinutes },
        });
      }
      for (const hook of completedHooks) await hook(tx, updated);
    }
    return toSessionDto(updated);
  });
}

export async function listSessions(
  db: DbOrTx,
  userId: string,
  opts: { examId?: string; limit: number },
): Promise<StudySessionDto[]> {
  const sessions = await db.studySession.findMany({
    where: { userId, ...(opts.examId ? { examId: opts.examId } : {}) },
    orderBy: { startedAt: "desc" },
    take: opts.limit,
  });
  return sessions.map(toSessionDto);
}
