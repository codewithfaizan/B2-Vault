import "server-only";
import { createHash } from "node:crypto";
import type {
  CreateNoteInput,
  NoteDto,
  NoteSummaryDto,
  NoteVersionDto,
  UpdateNoteInput,
} from "@/contracts/notes";
import type { Note, NoteSource, Prisma } from "@/generated/prisma/client";
import type { DbOrTx } from "@/server/db/client";
import { canonicalJson } from "@/server/domain/canonical";
import { slugify } from "@/server/domain/text";
import { AppError, notFound } from "@/server/http/errors";
import { audit } from "@/server/modules/audit/service";

const MAX_VERSIONS_KEPT = 50;

export function noteHash(title: string, body: string, frontmatter: unknown): string {
  return createHash("sha256").update(canonicalJson({ title, body, frontmatter })).digest("hex");
}

function excerpt(body: string): string {
  return body
    .replace(/^---[\s\S]*?\n---\n?/, "")
    .replace(/[#>*_`[\]]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 200);
}

export function toNoteSummary(n: Note): NoteSummaryDto {
  return {
    id: n.id,
    title: n.title,
    slug: n.slug,
    examId: n.examId,
    topicId: n.topicId,
    source: n.source,
    version: n.version,
    updatedAt: n.updatedAt.toISOString(),
    excerpt: excerpt(n.body),
  };
}

export function toNoteDto(n: Note): NoteDto {
  return {
    ...toNoteSummary(n),
    body: n.body,
    frontmatter: (n.frontmatter as Record<string, unknown>) ?? {},
    createdAt: n.createdAt.toISOString(),
  };
}

async function assertRefs(db: DbOrTx, userId: string, examId?: string | null, topicId?: string | null) {
  if (examId && !(await db.exam.count({ where: { id: examId, userId } }))) throw notFound("Exam");
  if (topicId) {
    const t = await db.syllabusTopic.findFirst({ where: { id: topicId, userId }, select: { examId: true } });
    if (!t) throw notFound("Topic");
    if (examId && t.examId !== examId)
      throw new AppError("VALIDATION_ERROR", "The topic belongs to a different exam");
  }
}

/** Picks a slug unique for the user: "title", "title-2", … */
async function uniqueSlug(db: DbOrTx, userId: string, title: string, exceptId?: string): Promise<string> {
  const base = slugify(title);
  const taken = new Set(
    (
      await db.note.findMany({
        where: { userId, slug: { startsWith: base }, ...(exceptId ? { id: { not: exceptId } } : {}) },
        select: { slug: true },
      })
    ).map((n) => n.slug),
  );
  if (!taken.has(base)) return base;
  for (let i = 2; ; i++) if (!taken.has(`${base}-${i}`)) return `${base}-${i}`;
}

async function snapshot(db: DbOrTx, n: Note) {
  await db.noteVersion.create({
    data: {
      noteId: n.id,
      userId: n.userId,
      version: n.version,
      title: n.title,
      body: n.body,
      frontmatter: n.frontmatter as Prisma.InputJsonValue,
      contentHash: n.contentHash,
    },
  });
  const old = await db.noteVersion.findMany({
    where: { noteId: n.id },
    orderBy: { version: "desc" },
    skip: MAX_VERSIONS_KEPT,
    select: { id: true },
  });
  if (old.length) await db.noteVersion.deleteMany({ where: { id: { in: old.map((o) => o.id) } } });
}

export async function createNote(
  db: DbOrTx,
  userId: string,
  input: CreateNoteInput & { source?: NoteSource; slug?: string },
  actor: "USER" | "AGENT" | "SYSTEM" = "USER",
): Promise<NoteDto> {
  await assertRefs(db, userId, input.examId, input.topicId);
  const slug = input.slug ? slugify(input.slug) : await uniqueSlug(db, userId, input.title);
  const note = await db.note.create({
    data: {
      userId,
      examId: input.examId ?? null,
      topicId: input.topicId ?? null,
      title: input.title,
      slug,
      body: input.body,
      frontmatter: input.frontmatter as Prisma.InputJsonValue,
      source: input.source ?? "MANUAL",
      contentHash: noteHash(input.title, input.body, input.frontmatter),
    },
  });
  await snapshot(db, note);
  await audit(db, {
    userId,
    actorType: actor,
    action: "note.create",
    resourceType: "Note",
    resourceId: note.id,
  });
  return toNoteDto(note);
}

/**
 * Optimistic concurrency: applies only when `expectedVersion` matches. Each change creates an
 * immutable NoteVersion; an update that changes nothing returns the note unchanged.
 */
export async function updateNote(
  db: DbOrTx,
  userId: string,
  id: string,
  input: UpdateNoteInput,
  actor: "USER" | "AGENT" | "SYSTEM" = "USER",
): Promise<NoteDto> {
  const n = await db.note.findFirst({ where: { id, userId } });
  if (!n) throw notFound("Note");
  if (n.version !== input.expectedVersion) {
    throw new AppError("CONFLICT", "This note was changed elsewhere. Reload it and try again.", {
      currentVersion: n.version,
    });
  }
  if (input.topicId !== undefined) await assertRefs(db, userId, n.examId, input.topicId);
  const title = input.title ?? n.title;
  const body = input.body ?? n.body;
  const frontmatter = input.frontmatter ?? (n.frontmatter as Record<string, unknown>);
  const hash = noteHash(title, body, frontmatter);
  if (hash === n.contentHash && (input.topicId === undefined || input.topicId === n.topicId))
    return toNoteDto(n);
  const slug = title !== n.title ? await uniqueSlug(db, userId, title, n.id) : n.slug;
  const { count } = await db.note.updateMany({
    where: { id, userId, version: input.expectedVersion },
    data: {
      title,
      body,
      slug,
      frontmatter: frontmatter as Prisma.InputJsonValue,
      contentHash: hash,
      ...(input.topicId !== undefined ? { topicId: input.topicId } : {}),
      version: { increment: 1 },
    },
  });
  if (!count) throw new AppError("CONFLICT", "This note was changed elsewhere. Reload it and try again.");
  const updated = await db.note.findUniqueOrThrow({ where: { id } });
  await snapshot(db, updated);
  await audit(db, {
    userId,
    actorType: actor,
    action: "note.update",
    resourceType: "Note",
    resourceId: id,
    metadata: { version: updated.version },
  });
  return toNoteDto(updated);
}

/**
 * Create-or-replace by slug (used by agent workflows and imports so re-runs are idempotent).
 * Manual edits are never overwritten: if the existing note was edited by the user, a new note
 * with a suffixed slug is created instead.
 */
export async function upsertNoteBySlug(
  db: DbOrTx,
  userId: string,
  slug: string,
  input: CreateNoteInput & { source: NoteSource },
  actor: "USER" | "AGENT" | "SYSTEM",
): Promise<{ note: NoteDto; created: boolean }> {
  const existing = await db.note.findUnique({ where: { userId_slug: { userId, slug } } });
  if (!existing) return { note: await createNote(db, userId, { ...input, slug }, actor), created: true };
  if (existing.source === input.source) {
    const note = await updateNote(
      db,
      userId,
      existing.id,
      {
        title: input.title,
        body: input.body,
        frontmatter: input.frontmatter,
        expectedVersion: existing.version,
      },
      actor,
    );
    return { note, created: false };
  }
  const note = await createNote(db, userId, { ...input, slug: await uniqueSlug(db, userId, slug) }, actor);
  return { note, created: true };
}

export async function getNote(db: DbOrTx, userId: string, id: string): Promise<NoteDto> {
  const n = await db.note.findFirst({ where: { id, userId } });
  if (!n) throw notFound("Note");
  return toNoteDto(n);
}

export async function listNotes(
  db: DbOrTx,
  userId: string,
  q: { examId?: string; topicId?: string; q?: string; source?: NoteSource } = {},
): Promise<NoteSummaryDto[]> {
  const rows = await db.note.findMany({
    where: {
      userId,
      ...(q.examId ? { examId: q.examId } : {}),
      ...(q.topicId ? { topicId: q.topicId } : {}),
      ...(q.source ? { source: q.source } : {}),
      ...(q.q
        ? {
            OR: [
              { title: { contains: q.q, mode: "insensitive" as const } },
              { body: { contains: q.q, mode: "insensitive" as const } },
            ],
          }
        : {}),
    },
    orderBy: { updatedAt: "desc" },
    take: 500,
  });
  return rows.map(toNoteSummary);
}

export async function listNoteVersions(db: DbOrTx, userId: string, id: string): Promise<NoteVersionDto[]> {
  if (!(await db.note.count({ where: { id, userId } }))) throw notFound("Note");
  const rows = await db.noteVersion.findMany({ where: { noteId: id, userId }, orderBy: { version: "desc" } });
  return rows.map((v) => ({
    version: v.version,
    title: v.title,
    body: v.body,
    contentHash: v.contentHash,
    createdAt: v.createdAt.toISOString(),
  }));
}

/** Restores an earlier version as a new version (history is never rewritten). */
export async function restoreNoteVersion(
  db: DbOrTx,
  userId: string,
  id: string,
  version: number,
  expectedVersion: number,
): Promise<NoteDto> {
  const v = await db.noteVersion.findFirst({ where: { noteId: id, userId, version } });
  if (!v) throw notFound("Note version");
  return updateNote(db, userId, id, {
    title: v.title,
    body: v.body,
    frontmatter: v.frontmatter as Record<string, string>,
    expectedVersion,
  });
}

export async function deleteNote(db: DbOrTx, userId: string, id: string): Promise<void> {
  const { count } = await db.note.deleteMany({ where: { id, userId } });
  if (!count) throw notFound("Note");
  await audit(db, { userId, action: "note.delete", resourceType: "Note", resourceId: id });
}
