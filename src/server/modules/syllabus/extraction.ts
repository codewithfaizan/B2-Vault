import "server-only";
import type {
  ImportSyllabusInput,
  SyllabusDraftInput,
  SyllabusImportResultDto,
  SyllabusPreviewDto,
} from "@/contracts/planning";
import type { TopicSource } from "@/generated/prisma/client";
import { getEnv } from "@/server/config/env";
import { runAiTask } from "@/server/ai/gateway";
import { syllabusExtractTask } from "@/server/ai/tasks/syllabus-extract";
import type { Db } from "@/server/db/client";
import type { Block } from "@/server/domain/documents/blocks";
import { blocksToSyllabus, countDraftTopics } from "@/server/domain/syllabus-extract";
import { normalizeTitle } from "@/server/domain/text";
import { extractDocument } from "@/server/documents/extract";
import { AppError, notFound } from "@/server/http/errors";
import type { Logger } from "@/server/observability/logger";
import { audit } from "@/server/modules/audit/service";
import { requireExam } from "@/server/modules/exams/service";
import { getStorage } from "@/server/storage";

async function loadBlocks(db: Db, userId: string, documentId: string) {
  const doc = await db.document.findFirst({ where: { id: documentId, userId } });
  if (!doc) throw notFound("Document");
  if (doc.status !== "READY") {
    throw new AppError(
      "INVALID_STATE",
      `The document is ${doc.status.toLowerCase()}; extraction needs a processed document`,
    );
  }
  const bytes = await getStorage().get(doc.storageKey);
  const extraction = await extractDocument(bytes, doc.mimeType);
  if (extraction.status !== "OK")
    throw new AppError("UNPROCESSABLE", "The document could not be read for extraction");
  return { doc, blocks: extraction.blocks };
}

function blocksToText(blocks: Block[], max: number): string {
  let out = "";
  for (const b of blocks) {
    const line = b.kind === "heading" ? `${"#".repeat(Math.min(6, b.level))} ${b.text}` : b.text;
    if (out.length + line.length + 2 > max) break;
    out += `${line}\n\n`;
  }
  return out.trim();
}

async function existingMatches(
  db: Db,
  userId: string,
  examId: string,
  draft: SyllabusDraftInput,
): Promise<number> {
  const topics = await db.syllabusTopic.findMany({
    where: { examId, userId },
    select: { normalizedTitle: true },
  });
  const have = new Set(topics.map((t) => t.normalizedTitle));
  return draft.subjects.reduce(
    (a, s) =>
      a +
      s.topics.reduce(
        (b, t) =>
          b +
          (have.has(normalizeTitle(t.title)) ? 1 : 0) +
          t.children.filter((c) => have.has(normalizeTitle(c.title))).length,
        0,
      ),
    0,
  );
}

/** Builds a syllabus draft for review. Nothing is written to the syllabus. */
export async function previewSyllabus(
  db: Db,
  userId: string,
  examId: string,
  input: { documentId: string; method: "deterministic" | "ai" },
  opts: { signal?: AbortSignal; log?: Logger } = {},
): Promise<SyllabusPreviewDto> {
  await requireExam(db, userId, examId);
  const { doc, blocks } = await loadBlocks(db, userId, input.documentId);
  let draft: SyllabusDraftInput;
  let warnings: string[] = [];
  let aiRequestId: string | null = null;

  if (input.method === "ai") {
    const max = Math.min(40_000, getEnv().AI_MAX_INPUT_CHARS - 4_000);
    const text = blocksToText(blocks, max);
    if (!text) throw new AppError("UNPROCESSABLE", "The document has no text to extract from");
    const r = await runAiTask(
      syllabusExtractTask,
      { documentTitle: doc.title, text },
      { db, userId, ...opts },
    );
    aiRequestId = r.aiRequestId;
    draft = {
      subjects: r.output.subjects.map((s) => ({
        name: s.name,
        officialWeight: null,
        topics: s.topics.map((t) => ({
          title: t.title,
          description: t.description,
          officialWeight: null,
          estimatedMinutes: t.estimatedMinutes,
          difficulty: t.difficulty,
          children: t.subtopics.map((c) => ({
            title: c.title,
            description: c.description,
            officialWeight: null,
            estimatedMinutes: c.estimatedMinutes,
            difficulty: c.difficulty,
          })),
        })),
      })),
    };
  } else {
    const d = blocksToSyllabus(blocks, doc.title);
    warnings = d.warnings;
    if (!d.subjects.length)
      throw new AppError("UNPROCESSABLE", "No syllabus structure was found in this document", { warnings });
    draft = { subjects: d.subjects };
  }
  return {
    documentId: doc.id,
    method: input.method,
    draft,
    stats: {
      subjects: draft.subjects.length,
      topics: countDraftTopics(draft),
      existingMatches: await existingMatches(db, userId, examId, draft),
    },
    warnings,
    aiRequestId,
  };
}

/**
 * Imports a reviewed draft in one transaction. Existing subjects/topics (same normalised name in the
 * same place) are reused and never duplicated, so importing twice is safe.
 */
export async function importSyllabus(
  db: Db,
  userId: string,
  examId: string,
  input: ImportSyllabusInput,
): Promise<SyllabusImportResultDto> {
  await requireExam(db, userId, examId);
  const source = input.source as TopicSource;
  return db.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Exam" WHERE id = ${examId} FOR UPDATE`;
      let subjectsCreated = 0;
      let topicsCreated = 0;
      let skippedDuplicates = 0;
      const subjects = await tx.subject.findMany({ where: { examId, userId } });
      let nextSubjectPos = subjects.reduce((a, s) => Math.max(a, s.position + 1), 0);

      const upsertTopic = async (
        subjectId: string,
        parentId: string | null,
        t: {
          title: string;
          description: string;
          officialWeight: number | null;
          estimatedMinutes?: number;
          difficulty?: number;
        },
      ) => {
        const parentKey = parentId ?? "";
        const normalizedTitle = normalizeTitle(t.title);
        const found = await tx.syllabusTopic.findUnique({
          where: { subjectId_parentKey_normalizedTitle: { subjectId, parentKey, normalizedTitle } },
        });
        if (found) {
          skippedDuplicates++;
          return found.id;
        }
        const position = await tx.syllabusTopic.count({ where: { subjectId, parentKey } });
        const created = await tx.syllabusTopic.create({
          data: {
            userId,
            examId,
            subjectId,
            parentId,
            parentKey,
            title: t.title,
            normalizedTitle,
            description: t.description ?? "",
            officialWeight: t.officialWeight ?? null,
            estimatedMinutes: t.estimatedMinutes ?? 60,
            difficulty: t.difficulty ?? 3,
            position,
            source,
          },
        });
        topicsCreated++;
        return created.id;
      };

      for (const s of input.subjects) {
        let subject = subjects.find((x) => normalizeTitle(x.name) === normalizeTitle(s.name));
        if (!subject) {
          subject = await tx.subject.create({
            data: {
              userId,
              examId,
              name: s.name,
              officialWeight: s.officialWeight ?? null,
              position: nextSubjectPos++,
            },
          });
          subjects.push(subject);
          subjectsCreated++;
        }
        for (const t of s.topics) {
          const id = await upsertTopic(subject.id, null, t);
          for (const c of t.children) await upsertTopic(subject.id, id, c);
        }
      }
      await audit(tx, {
        userId,
        action: "syllabus.import",
        resourceType: "Exam",
        resourceId: examId,
        metadata: { source: input.source, subjectsCreated, topicsCreated, skippedDuplicates },
      });
      return { subjectsCreated, topicsCreated, skippedDuplicates };
    },
    { timeout: 60_000 },
  );
}
