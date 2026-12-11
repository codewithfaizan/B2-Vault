import type {
  CreateSubjectInput,
  CreateTopicInput,
  SubjectDto,
  SyllabusDto,
  TopicDto,
  UpdateSubjectInput,
  UpdateTopicInput,
} from "@/contracts/syllabus";
import type { SyllabusTopic, TopicSource } from "@/generated/prisma/client";
import type { Db, DbOrTx, Tx } from "@/server/db/client";
import { isUniqueViolation } from "@/server/db/errors";
import { findCycle } from "@/server/domain/graph";
import { normalizeTitle } from "@/server/domain/text";
import { AppError, notFound } from "@/server/http/errors";
import { requireExam } from "@/server/modules/exams/service";

// ───────────── Subjects ─────────────

export async function createSubject(
  db: DbOrTx,
  userId: string,
  examId: string,
  input: CreateSubjectInput,
): Promise<SubjectDto> {
  await requireExam(db, userId, examId);
  const position = input.position ?? (await db.subject.count({ where: { examId } }));
  try {
    const s = await db.subject.create({
      data: { userId, examId, name: input.name, officialWeight: input.officialWeight ?? null, position },
    });
    return { ...pickSubject(s), topicCount: 0 };
  } catch (e) {
    if (isUniqueViolation(e))
      throw new AppError("DUPLICATE", `A subject named "${input.name}" already exists`);
    throw e;
  }
}

export async function updateSubject(
  db: DbOrTx,
  userId: string,
  subjectId: string,
  input: UpdateSubjectInput,
): Promise<SubjectDto> {
  await requireSubject(db, userId, subjectId);
  try {
    const s = await db.subject.update({
      where: { id: subjectId },
      data: { name: input.name, officialWeight: input.officialWeight, position: input.position },
      include: { _count: { select: { topics: true } } },
    });
    return { ...pickSubject(s), topicCount: s._count.topics };
  } catch (e) {
    if (isUniqueViolation(e))
      throw new AppError("DUPLICATE", `A subject named "${input.name}" already exists`);
    throw e;
  }
}

export async function deleteSubject(db: DbOrTx, userId: string, subjectId: string): Promise<void> {
  const { count } = await db.subject.deleteMany({ where: { id: subjectId, userId } });
  if (count === 0) throw notFound("Subject");
}

async function requireSubject(db: DbOrTx, userId: string, subjectId: string) {
  const s = await db.subject.findFirst({ where: { id: subjectId, userId } });
  if (!s) throw notFound("Subject");
  return s;
}

function pickSubject(s: {
  id: string;
  examId: string;
  name: string;
  officialWeight: number | null;
  position: number;
}) {
  return { id: s.id, examId: s.examId, name: s.name, officialWeight: s.officialWeight, position: s.position };
}

// ───────────── Topics ─────────────

export function toTopicDto(t: SyllabusTopic & { prerequisites?: { prerequisiteId: string }[] }): TopicDto {
  return {
    id: t.id,
    examId: t.examId,
    subjectId: t.subjectId,
    parentId: t.parentId,
    title: t.title,
    description: t.description,
    learningObjectives: t.learningObjectives,
    officialWeight: t.officialWeight,
    estimatedMinutes: t.estimatedMinutes,
    difficulty: t.difficulty,
    position: t.position,
    source: t.source,
    mastery: t.mastery,
    prerequisiteIds: (t.prerequisites ?? []).map((p) => p.prerequisiteId),
  };
}

export async function requireTopic(db: DbOrTx, userId: string, topicId: string): Promise<SyllabusTopic> {
  const t = await db.syllabusTopic.findFirst({ where: { id: topicId, userId } });
  if (!t) throw notFound("Topic");
  return t;
}

export async function createTopic(
  db: DbOrTx,
  userId: string,
  subjectId: string,
  input: CreateTopicInput,
  source: TopicSource = "MANUAL",
): Promise<TopicDto> {
  const subject = await requireSubject(db, userId, subjectId);
  const parentId = input.parentId ?? null;
  if (parentId) {
    const parent = await db.syllabusTopic.findFirst({ where: { id: parentId, userId, subjectId } });
    if (!parent) throw new AppError("VALIDATION_ERROR", "Parent topic must belong to the same subject");
  }
  const position =
    input.position ?? (await db.syllabusTopic.count({ where: { subjectId, parentKey: parentId ?? "" } }));
  try {
    const t = await db.syllabusTopic.create({
      data: {
        userId,
        examId: subject.examId,
        subjectId,
        parentId,
        parentKey: parentId ?? "",
        title: input.title,
        normalizedTitle: normalizeTitle(input.title),
        description: input.description ?? "",
        learningObjectives: input.learningObjectives ?? [],
        officialWeight: input.officialWeight ?? null,
        estimatedMinutes: input.estimatedMinutes ?? 60,
        difficulty: input.difficulty ?? 3,
        position,
        source,
      },
    });
    return toTopicDto(t);
  } catch (e) {
    if (isUniqueViolation(e))
      throw new AppError("DUPLICATE", `A topic titled "${input.title}" already exists here`);
    throw e;
  }
}

export async function updateTopic(
  db: Db,
  userId: string,
  topicId: string,
  input: UpdateTopicInput,
): Promise<TopicDto> {
  const current = await requireTopic(db, userId, topicId);
  try {
    return await db.$transaction(async (tx) => {
      const t = await tx.syllabusTopic.update({
        where: { id: topicId },
        data: {
          title: input.title,
          normalizedTitle: input.title ? normalizeTitle(input.title) : undefined,
          description: input.description,
          learningObjectives: input.learningObjectives,
          officialWeight: input.officialWeight,
          estimatedMinutes: input.estimatedMinutes,
          difficulty: input.difficulty,
          position: input.position,
          ...(input.mastery !== undefined ? { mastery: input.mastery, masteryUpdatedAt: new Date() } : {}),
        },
        include: { prerequisites: { select: { prerequisiteId: true } } },
      });
      if (input.mastery !== undefined && input.mastery !== current.mastery) {
        await tx.progressRecord.create({
          data: {
            userId,
            examId: current.examId,
            topicId,
            source: "MANUAL",
            masteryBefore: current.mastery,
            masteryAfter: input.mastery,
            note: "Manually adjusted",
          },
        });
      }
      return toTopicDto(t);
    });
  } catch (e) {
    if (isUniqueViolation(e))
      throw new AppError("DUPLICATE", `A topic titled "${input.title}" already exists here`);
    throw e;
  }
}

export async function deleteTopic(db: DbOrTx, userId: string, topicId: string): Promise<void> {
  const { count } = await db.syllabusTopic.deleteMany({ where: { id: topicId, userId } });
  if (count === 0) throw notFound("Topic");
}

export async function getSyllabus(db: DbOrTx, userId: string, examId: string): Promise<SyllabusDto> {
  await requireExam(db, userId, examId);
  const subjects = await db.subject.findMany({
    where: { examId, userId },
    orderBy: [{ position: "asc" }, { name: "asc" }],
    include: {
      topics: {
        orderBy: [{ position: "asc" }, { title: "asc" }],
        include: { prerequisites: { select: { prerequisiteId: true } } },
      },
    },
  });
  return {
    examId,
    subjects: subjects.map((s) => ({
      ...pickSubject(s),
      topicCount: s.topics.length,
      topics: s.topics.map(toTopicDto),
    })),
  };
}

// ───────────── Prerequisites ─────────────

/**
 * Replaces a topic's prerequisite set. The exam row is locked (FOR UPDATE) so concurrent edits
 * cannot jointly introduce a cycle; the resulting graph is checked before committing.
 */
export async function setPrerequisites(
  db: Db,
  userId: string,
  topicId: string,
  prerequisiteIds: string[],
): Promise<TopicDto> {
  return db.$transaction(async (tx: Tx) => {
    const topic = await requireTopic(tx, userId, topicId);
    await tx.$queryRaw`SELECT id FROM "Exam" WHERE id = ${topic.examId} FOR UPDATE`;

    if (prerequisiteIds.includes(topicId)) {
      throw new AppError("VALIDATION_ERROR", "A topic cannot be its own prerequisite");
    }
    const prereqs = await tx.syllabusTopic.findMany({
      where: { id: { in: prerequisiteIds }, userId, examId: topic.examId },
      select: { id: true },
    });
    if (prereqs.length !== prerequisiteIds.length) {
      throw new AppError("VALIDATION_ERROR", "Prerequisites must be topics of the same exam");
    }

    const existing = await tx.topicPrerequisite.findMany({
      where: { userId, topic: { examId: topic.examId }, NOT: { topicId } },
      select: { topicId: true, prerequisiteId: true },
    });
    const proposed = [...existing, ...prerequisiteIds.map((p) => ({ topicId, prerequisiteId: p }))];
    const cycle = findCycle([], proposed);
    if (cycle) {
      const titles = await tx.syllabusTopic.findMany({
        where: { id: { in: cycle } },
        select: { id: true, title: true },
      });
      const byId = new Map(titles.map((t) => [t.id, t.title]));
      throw new AppError("UNPROCESSABLE", "These prerequisites would create a circular dependency", {
        cycle: cycle.map((id) => ({ id, title: byId.get(id) ?? id })),
      });
    }

    await tx.topicPrerequisite.deleteMany({ where: { topicId } });
    if (prerequisiteIds.length) {
      await tx.topicPrerequisite.createMany({
        data: prerequisiteIds.map((prerequisiteId) => ({ topicId, prerequisiteId, userId })),
      });
    }
    const updated = await tx.syllabusTopic.findUniqueOrThrow({
      where: { id: topicId },
      include: { prerequisites: { select: { prerequisiteId: true } } },
    });
    return toTopicDto(updated);
  });
}
