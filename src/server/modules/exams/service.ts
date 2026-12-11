import type { CreateExamInput, ExamDto, UpdateExamInput } from "@/contracts/exams";
import type { Exam, ExamStatus } from "@/generated/prisma/client";
import type { DbOrTx } from "@/server/db/client";
import { isUniqueViolation } from "@/server/db/errors";
import { diffDays, formatDateOnly, parseDateOnly, todayInTimeZone } from "@/server/domain/dates";
import { AppError, notFound } from "@/server/http/errors";
import { audit } from "@/server/modules/audit/service";

type ExamWithCounts = Exam & { _count: { subjects: number; topics: number; documents: number } };
const withCounts = { _count: { select: { subjects: true, topics: true, documents: true } } } as const;

export async function userToday(db: DbOrTx, userId: string, now = new Date()): Promise<string> {
  const profile = await db.learnerProfile.findUnique({ where: { userId }, select: { timezone: true } });
  return todayInTimeZone(profile?.timezone ?? "UTC", now);
}

export function toExamDto(e: ExamWithCounts, today: string): ExamDto {
  const target = formatDateOnly(e.targetDate);
  return {
    id: e.id,
    name: e.name,
    description: e.description,
    targetDate: target,
    status: e.status,
    weekdayMinutes: e.weekdayMinutes,
    version: e.version,
    daysRemaining: diffDays(today, target),
    counts: e._count,
    createdAt: e.createdAt.toISOString(),
    updatedAt: e.updatedAt.toISOString(),
  };
}

/** Ownership-checked lookup used by every module that hangs data off an exam. */
export async function requireExam(db: DbOrTx, userId: string, examId: string): Promise<Exam> {
  const exam = await db.exam.findFirst({ where: { id: examId, userId } });
  if (!exam) throw notFound("Exam");
  return exam;
}

function assertNotPast(targetDate: string, today: string) {
  if (targetDate < today) {
    throw new AppError("VALIDATION_ERROR", "The exam date is in the past. Choose today or a future date.", [
      { path: "targetDate", message: "Date is in the past" },
    ]);
  }
}

export async function createExam(db: DbOrTx, userId: string, input: CreateExamInput): Promise<ExamDto> {
  const today = await userToday(db, userId);
  assertNotPast(input.targetDate, today);
  try {
    const exam = await db.exam.create({
      data: {
        userId,
        name: input.name,
        description: input.description,
        targetDate: parseDateOnly(input.targetDate),
        weekdayMinutes: input.weekdayMinutes ?? [],
      },
      include: withCounts,
    });
    await audit(db, { userId, action: "exam.create", resourceType: "Exam", resourceId: exam.id });
    return toExamDto(exam, today);
  } catch (e) {
    if (isUniqueViolation(e)) throw new AppError("DUPLICATE", `An exam named "${input.name}" already exists`);
    throw e;
  }
}

export async function listExams(db: DbOrTx, userId: string, status?: ExamStatus): Promise<ExamDto[]> {
  const today = await userToday(db, userId);
  const exams = await db.exam.findMany({
    where: { userId, ...(status ? { status } : {}) },
    include: withCounts,
    orderBy: [{ status: "asc" }, { targetDate: "asc" }],
  });
  return exams.map((e) => toExamDto(e, today));
}

export async function getExam(db: DbOrTx, userId: string, examId: string): Promise<ExamDto> {
  const exam = await db.exam.findFirst({ where: { id: examId, userId }, include: withCounts });
  if (!exam) throw notFound("Exam");
  return toExamDto(exam, await userToday(db, userId));
}

export interface UpdateExamResult {
  exam: ExamDto;
  targetDateChanged: boolean;
}

/**
 * Optimistic concurrency: the update applies only if `expectedVersion` matches. A stale
 * version yields CONFLICT with the current version so the client can refresh and retry.
 */
export async function updateExam(
  db: DbOrTx,
  userId: string,
  examId: string,
  input: UpdateExamInput,
): Promise<UpdateExamResult> {
  const current = await requireExam(db, userId, examId);
  const today = await userToday(db, userId);
  const targetDateChanged =
    input.targetDate !== undefined && input.targetDate !== formatDateOnly(current.targetDate);
  if (targetDateChanged) assertNotPast(input.targetDate!, today);

  try {
    const { count } = await db.exam.updateMany({
      where: { id: examId, userId, version: input.expectedVersion },
      data: {
        name: input.name,
        description: input.description,
        status: input.status,
        targetDate: input.targetDate ? parseDateOnly(input.targetDate) : undefined,
        weekdayMinutes: input.weekdayMinutes,
        version: { increment: 1 },
      },
    });
    if (count === 0) {
      const latest = await db.exam.findFirst({ where: { id: examId, userId }, select: { version: true } });
      if (!latest) throw notFound("Exam");
      throw new AppError("CONFLICT", "This exam was changed elsewhere. Reload and try again.", {
        currentVersion: latest.version,
      });
    }
  } catch (e) {
    if (isUniqueViolation(e)) throw new AppError("DUPLICATE", `An exam named "${input.name}" already exists`);
    throw e;
  }
  await audit(db, {
    userId,
    action: "exam.update",
    resourceType: "Exam",
    resourceId: examId,
    metadata: { fields: Object.keys(input).filter((k) => k !== "expectedVersion"), targetDateChanged },
  });
  return { exam: await getExam(db, userId, examId), targetDateChanged };
}

export async function deleteExam(db: DbOrTx, userId: string, examId: string): Promise<void> {
  const { count } = await db.exam.deleteMany({ where: { id: examId, userId } });
  if (count === 0) throw notFound("Exam");
  await audit(db, { userId, action: "exam.delete", resourceType: "Exam", resourceId: examId });
}
