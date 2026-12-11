import "server-only";
import { randomUUID } from "node:crypto";
import { lstat, mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { strToU8, unzipSync, zipSync, type Zippable } from "fflate";
import type {
  ImportFileResultDto,
  ImportResultDto,
  VaultConflictDto,
  VaultStatusDto,
  VaultSyncInput,
  VaultSyncResultDto,
} from "@/contracts/notes";
import { getEnv } from "@/server/config/env";
import type { Db, DbOrTx } from "@/server/db/client";
import {
  buildExport,
  EXPORT_ROOT,
  importTitle,
  isSafeRelativePath,
  sanitizeFrontmatter,
  sha256,
  type ExportExam,
  type ExportFile,
  type ExportInput,
} from "@/server/domain/obsidian";
import { slugify } from "@/server/domain/text";
import { splitFrontMatter } from "@/server/documents/extract-markdown";
import { AppError, isAppError } from "@/server/http/errors";
import { enforceRateLimit } from "@/server/http/rate-limit";
import { audit } from "@/server/modules/audit/service";
import { uploadDocument } from "@/server/modules/documents/service";
import { noteHash, updateNote, upsertNoteBySlug } from "@/server/modules/notes/service";
import { logger } from "@/server/observability/logger";
import type { StoragePort } from "@/server/storage";

const MAX_EXPORT_NOTES = 5000;
export const MAX_IMPORT_FILES = 500;
export const MAX_IMPORT_FILE_BYTES = 1024 * 1024;
export const MAX_IMPORT_TOTAL_BYTES = 50 * 1024 * 1024;
const MAX_NOTE_BODY = 200_000;

const iso = (d: Date) => d.toISOString();
const day = (d: Date) => d.toISOString().slice(0, 10);

// ── Export ──────────────────────────────────────────────────────────────────

export async function collectExport(db: DbOrTx, userId: string, examId?: string): Promise<ExportInput> {
  const exams = await db.exam.findMany({
    where: { userId, ...(examId ? { id: examId } : {}) },
    orderBy: [{ targetDate: "asc" }, { name: "asc" }],
    include: {
      topics: {
        orderBy: [{ subject: { position: "asc" } }, { position: "asc" }, { title: "asc" }],
        include: { subject: { select: { name: true } }, prerequisites: { select: { prerequisiteId: true } } },
      },
      plan: {
        include: {
          activeVersion: { include: { tasks: { orderBy: [{ scheduledDate: "asc" }, { position: "asc" }] } } },
        },
      },
    },
  });
  if (examId && !exams.length) throw new AppError("NOT_FOUND", "Exam not found");
  const notes = await db.note.findMany({
    where: { userId, ...(examId ? { examId } : {}) },
    orderBy: { slug: "asc" },
    take: MAX_EXPORT_NOTES,
  });
  return {
    exams: exams.map((e): ExportExam => ({
      id: e.id,
      name: e.name,
      description: e.description,
      targetDate: day(e.targetDate),
      status: e.status,
      topics: e.topics.map((t) => ({
        id: t.id,
        title: t.title,
        subjectName: t.subject.name,
        mastery: t.masteryUpdatedAt ? t.mastery : null,
        prerequisiteIds: t.prerequisites.map((p) => p.prerequisiteId),
      })),
      plan: e.plan?.activeVersion
        ? {
            versionNumber: e.plan.activeVersion.versionNumber,
            feasibility: e.plan.activeVersion.feasibility,
            summary: e.plan.activeVersion.summary,
            startDate: day(e.plan.activeVersion.startDate),
            targetDate: day(e.plan.activeVersion.targetDate),
            tasks: e.plan.activeVersion.tasks.map((t) => ({
              scheduledDate: day(t.scheduledDate),
              title: t.title,
              kind: t.kind,
              plannedMinutes: t.plannedMinutes,
              status: t.status,
              topicId: t.topicId,
            })),
          }
        : null,
    })),
    notes: notes.map((n) => ({
      id: n.id,
      title: n.title,
      slug: n.slug,
      body: n.body,
      frontmatter: (n.frontmatter as Record<string, unknown>) ?? {},
      source: n.source,
      version: n.version,
      examId: n.examId,
      topicId: n.topicId,
      createdAt: iso(n.createdAt),
      updatedAt: iso(n.updatedAt),
    })),
  };
}

export async function exportFiles(db: DbOrTx, userId: string, examId?: string): Promise<ExportFile[]> {
  return buildExport(await collectExport(db, userId, examId));
}

/** Zip with a fixed timestamp so identical content gives an identical archive. */
export function zipFiles(files: ExportFile[], root = EXPORT_ROOT): Uint8Array {
  const tree: Zippable = {};
  const mtime = new Date("2020-01-01T00:00:00Z");
  for (const f of files) tree[`${root}/${f.path}`] = [strToU8(f.content), { mtime }];
  return zipSync(tree, { level: 6 });
}

export async function exportZip(db: DbOrTx, userId: string, examId?: string): Promise<Uint8Array> {
  await enforceRateLimit(db, userId, "export.markdown");
  const files = await exportFiles(db, userId, examId);
  await audit(db, {
    userId,
    action: "export.markdown",
    ...(examId ? { resourceType: "Exam", resourceId: examId } : {}),
    metadata: { files: files.length },
  });
  return zipFiles(files);
}

// ── Vault sync ──────────────────────────────────────────────────────────────
// The vault path is user-configured at runtime: fs calls are marked turbopackIgnore so the
// build does not trace (and bundle) the whole project for them.

/** Vault sync writes to the server's filesystem, so it exists only in local/test environments. */
export function vaultRoot(): string | null {
  const env = getEnv();
  if (!env.OBSIDIAN_VAULT_PATH || !(env.APP_ENV === "local" || env.APP_ENV === "test")) return null;
  return path.resolve(env.OBSIDIAN_VAULT_PATH);
}

function requireVaultRoot(): string {
  const root = vaultRoot();
  if (!root)
    throw new AppError(
      "INVALID_STATE",
      "Obsidian vault sync is not configured. Set OBSIDIAN_VAULT_PATH in .env.local (local installs only), or download the Markdown export instead.",
    );
  return root;
}

export async function getVaultStatus(db: DbOrTx, userId: string): Promise<VaultStatusDto> {
  const root = vaultRoot();
  const agg = await db.vaultFile.aggregate({
    where: { userId },
    _count: { _all: true },
    _max: { lastWrittenAt: true },
  });
  return {
    configured: !!root,
    folder: root ? `${path.basename(root)}/${EXPORT_ROOT}` : null,
    lastSyncedAt: agg._max.lastWrittenAt ? iso(agg._max.lastWrittenAt) : null,
    trackedFiles: agg._count._all,
  };
}

function resolveInside(root: string, rel: string): string {
  if (!isSafeRelativePath(rel)) throw new AppError("VALIDATION_ERROR", `Unsafe path: ${rel}`);
  const abs = path.resolve(root, EXPORT_ROOT, ...rel.split("/"));
  const base = path.resolve(root, EXPORT_ROOT) + path.sep;
  if (!abs.startsWith(base)) throw new AppError("VALIDATION_ERROR", `Unsafe path: ${rel}`);
  return abs;
}

async function readIfExists(abs: string): Promise<{ bytes: Buffer; symlink: boolean } | null> {
  try {
    const st = await lstat(/*turbopackIgnore: true*/ abs);
    if (st.isSymbolicLink()) return { bytes: Buffer.alloc(0), symlink: true };
    if (!st.isFile()) return { bytes: Buffer.alloc(0), symlink: true };
    return { bytes: await readFile(/*turbopackIgnore: true*/ abs), symlink: false };
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw e;
  }
}

/** Write-then-rename so a crash never leaves a half-written note in the vault. */
async function atomicWrite(abs: string, content: string): Promise<void> {
  await mkdir(/*turbopackIgnore: true*/ path.dirname(abs), { recursive: true });
  const tmp = `${abs}.${randomUUID().slice(0, 8)}.tmp`;
  try {
    await writeFile(/*turbopackIgnore: true*/ tmp, content, "utf8");
    await rename(/*turbopackIgnore: true*/ tmp, abs);
  } catch (e) {
    await rm(/*turbopackIgnore: true*/ tmp, { force: true }).catch(() => undefined);
    throw e;
  }
}

/**
 * One-way export into `<vault>/PersonalAIWorkspace` with conflict detection:
 * a file is overwritten only if its current bytes are exactly what this app last wrote.
 * Files edited in Obsidian (or created there) are reported as conflicts and left untouched
 * unless the request carries an explicit resolution for that path.
 */
export async function syncVault(db: Db, userId: string, input: VaultSyncInput): Promise<VaultSyncResultDto> {
  const root = requireVaultRoot();
  await enforceRateLimit(db, userId, "export.vault_sync");
  try {
    if (!(await stat(/*turbopackIgnore: true*/ root)).isDirectory()) throw new Error("not a directory");
  } catch {
    throw new AppError("INVALID_STATE", "OBSIDIAN_VAULT_PATH does not point to an existing folder.");
  }
  const resolutions = new Map(input.resolutions.map((r) => [r.path, r.action]));
  const result: VaultSyncResultDto = {
    root: `${path.basename(root)}/${EXPORT_ROOT}`,
    written: [],
    unchanged: [],
    imported: [],
    conflicts: [],
  };

  // Imports first: a resolved "import" changes the note, so the export must be rebuilt after.
  for (const [rel, action] of resolutions) {
    if (action !== "import") continue;
    const disk = await readIfExists(resolveInside(root, rel));
    if (!disk || disk.symlink) continue;
    const r = await importMarkdownFile(db, userId, rel, disk.bytes, { force: true });
    if (r.status === "updated" || r.status === "unchanged") result.imported.push(rel);
  }

  const files = await exportFiles(db, userId, input.examId);
  const records = new Map(
    (await db.vaultFile.findMany({ where: { userId } })).map((r) => [r.relativePath, r]),
  );

  for (const f of files) {
    const key = `${EXPORT_ROOT}/${f.path}`;
    const abs = resolveInside(root, f.path);
    const newHash = sha256(f.content);
    const disk = await readIfExists(abs);
    const rec = records.get(key);
    const remember = () =>
      db.vaultFile.upsert({
        where: { userId_relativePath: { userId, relativePath: key } },
        create: { userId, relativePath: key, lastWrittenHash: newHash },
        update: { lastWrittenHash: newHash, lastWrittenAt: new Date() },
      });

    if (disk?.symlink) {
      result.conflicts.push({ path: f.path, reason: "symlink", importable: false });
      continue;
    }
    const diskHash = disk ? sha256(disk.bytes) : null;
    if (diskHash === newHash) {
      if (!rec || rec.lastWrittenHash !== newHash) await remember();
      result.unchanged.push(f.path);
      continue;
    }
    const ours = !disk || (rec && rec.lastWrittenHash === diskHash);
    const resolution = resolutions.get(f.path);
    if (ours || resolution === "overwrite" || (resolution === "import" && result.imported.includes(f.path))) {
      await atomicWrite(abs, f.content);
      await remember();
      result.written.push(f.path);
      continue;
    }
    const importable =
      f.path.startsWith("Notes/") &&
      /^paw_type:\s*note\s*$/m.test(disk!.bytes.toString("utf8").slice(0, 2000));
    result.conflicts.push({
      path: f.path,
      reason: rec ? "modified_in_vault" : "not_created_by_app",
      importable,
    });
  }

  await audit(db, {
    userId,
    action: "export.vault_sync",
    metadata: {
      written: result.written.length,
      unchanged: result.unchanged.length,
      imported: result.imported.length,
      conflicts: result.conflicts.length,
    },
  });
  return result;
}

// ── Import ──────────────────────────────────────────────────────────────────

export interface ImportSource {
  path: string;
  bytes: Uint8Array;
}

function normalizeImportPath(p: string): string {
  return p.replace(/\\/g, "/").replace(/^\.?\/+/, "");
}

const isMarkdown = (p: string) => /\.(md|markdown)$/i.test(p);

/**
 * Expands uploaded files (Markdown files and/or zipped vaults) into a bounded list of Markdown
 * sources. Hidden folders (.obsidian, .trash, .git) and unsafe paths are skipped.
 */
export function expandImportSources(uploads: ImportSource[]): {
  sources: ImportSource[];
  skipped: ImportFileResultDto[];
} {
  const sources: ImportSource[] = [];
  const skipped: ImportFileResultDto[] = [];
  let total = 0;
  const skip = (p: string, message: string) =>
    skipped.push({ path: p, status: "skipped", noteId: null, documentId: null, message });
  const add = (p: string, bytes: Uint8Array) => {
    if (sources.length >= MAX_IMPORT_FILES)
      return skip(p, `Only ${MAX_IMPORT_FILES} files can be imported at once`);
    if (bytes.length > MAX_IMPORT_FILE_BYTES) return skip(p, "File is larger than 1 MB");
    if (total + bytes.length > MAX_IMPORT_TOTAL_BYTES) return skip(p, "Import size limit reached");
    total += bytes.length;
    sources.push({ path: p, bytes });
  };

  for (const u of uploads) {
    const p = normalizeImportPath(u.path);
    if (/\.zip$/i.test(p)) {
      let entries: Record<string, Uint8Array>;
      try {
        entries = unzipSync(u.bytes, {
          filter: (f) => {
            const name = normalizeImportPath(f.name);
            return isMarkdown(name) && isSafeRelativePath(name) && f.originalSize <= MAX_IMPORT_FILE_BYTES;
          },
        });
      } catch {
        skip(p, "Not a valid zip archive");
        continue;
      }
      for (const [name, bytes] of Object.entries(entries).sort(([a], [b]) => a.localeCompare(b)))
        add(normalizeImportPath(name), bytes);
    } else if (isMarkdown(p)) {
      if (!isSafeRelativePath(p)) skip(p, "Unsafe file path");
      else add(p, u.bytes);
    } else {
      skip(p, "Only Markdown (.md) files or a zipped vault can be imported");
    }
  }
  return { sources, skipped };
}

/**
 * Imports one Markdown file as a note.
 *  - Files exported by this app (front matter `paw_id`) update their note, but only when the
 *    note has not changed since the export (`paw_version`), unless `force` is set.
 *  - Other files are upserted by a slug derived from their path, so re-importing the same
 *    vault is idempotent and never overwrites notes written in the app.
 */
export async function importMarkdownFile(
  db: Db,
  userId: string,
  filePath: string,
  bytes: Uint8Array,
  opts: { examId?: string; force?: boolean } = {},
): Promise<ImportFileResultDto> {
  const res = (
    status: ImportFileResultDto["status"],
    noteId: string | null,
    message: string | null = null,
  ) => ({
    path: filePath,
    status,
    noteId,
    documentId: null,
    message,
  });
  const text = new TextDecoder("utf-8").decode(bytes);
  const { data, body: rawBody } = splitFrontMatter(text);
  const body = rawBody.replace(/\r\n?/g, "\n").replace(/^\n+/, "");
  if (body.length > MAX_NOTE_BODY) return res("skipped", null, "Note is longer than 200,000 characters");
  if (data.paw_type && data.paw_type !== "note")
    return res("skipped", null, "Generated by the export (exam/roadmap pages are not imported)");

  const title = importTitle(data, body, filePath);
  const frontmatter = sanitizeFrontmatter(data);
  for (const k of ["source", "exam", "created", "updated"]) delete frontmatter[k];

  const pawId = typeof data.paw_id === "string" ? data.paw_id : null;
  if (pawId && /^[0-9a-f-]{36}$/i.test(pawId)) {
    const note = await db.note.findFirst({ where: { id: pawId, userId } });
    if (note) {
      const merged = {
        ...(note.frontmatter as Record<string, string | number | boolean | string[]>),
        ...frontmatter,
      };
      // The export normalises line endings and the trailing newline; compare on that basis.
      const norm = (b: string) => b.replace(/\r\n?/g, "\n").trimEnd();
      if (
        noteHash(title, norm(body), merged) ===
        noteHash(note.title, norm(note.body), note.frontmatter as Record<string, unknown>)
      )
        return res("unchanged", note.id);
      if (!opts.force && data.paw_version !== note.version)
        return res(
          "conflict",
          note.id,
          `The note changed in the app after this file was exported (v${String(data.paw_version)} → v${note.version}). Resolve it from vault sync or edit the note directly.`,
        );
      await updateNote(db, userId, note.id, {
        title,
        body,
        frontmatter: merged,
        expectedVersion: note.version,
      });
      return res("updated", note.id);
    }
  }

  const slug = slugify(filePath.replace(/\.(md|markdown)$/i, ""), 80);
  const before = await db.note.findUnique({ where: { userId_slug: { userId, slug } } });
  const { note, created } = await upsertNoteBySlug(
    db,
    userId,
    slug,
    { title, body, frontmatter, examId: opts.examId ?? null, source: "IMPORTED" },
    "USER",
  );
  if (created) return res("created", note.id);
  return res(before && before.version === note.version ? "unchanged" : "updated", note.id);
}

export async function importMarkdown(
  db: Db,
  storage: StoragePort,
  userId: string,
  uploads: ImportSource[],
  opts: { examId?: string; asDocuments: boolean },
): Promise<ImportResultDto> {
  if (opts.examId && !(await db.exam.count({ where: { id: opts.examId, userId } })))
    throw new AppError("NOT_FOUND", "Exam not found");
  await enforceRateLimit(db, userId, "import.markdown");
  const { sources, skipped } = expandImportSources(uploads);
  const files: ImportFileResultDto[] = [...skipped];
  for (const s of sources) {
    let r: ImportFileResultDto;
    try {
      r = await importMarkdownFile(db, userId, s.path, s.bytes, { examId: opts.examId });
    } catch (e) {
      if (!isAppError(e)) logger.warn("markdown import failed", { error: e });
      r = {
        path: s.path,
        status: "skipped",
        noteId: null,
        documentId: null,
        message: isAppError(e) ? e.message : "Could not import this file",
      };
    }
    // Imported notes also become searchable documents (chunked + full-text indexed).
    if (opts.asDocuments && (r.status === "created" || r.status === "updated")) {
      try {
        const doc = await uploadDocument(
          db,
          storage,
          userId,
          {
            filename: s.path.split("/").pop()!,
            bytes: s.bytes,
            kind: "NOTES",
            examId: opts.examId,
            title: (await db.note.findUnique({ where: { id: r.noteId! }, select: { title: true } }))?.title,
          },
          { skipRateLimit: true },
        );
        r.documentId = doc.id;
      } catch (e) {
        if (isAppError(e) && e.code === "DUPLICATE")
          r.documentId = (e.details as { documentId?: string } | undefined)?.documentId ?? null;
        else
          r.message = `Saved as a note, but not indexed for search: ${isAppError(e) ? e.message : "error"}`;
      }
    }
    files.push(r);
  }
  const count = (s: ImportFileResultDto["status"]) => files.filter((f) => f.status === s).length;
  await audit(db, {
    userId,
    action: "import.markdown",
    metadata: { created: count("created"), updated: count("updated"), files: files.length },
  });
  return {
    files,
    created: count("created"),
    updated: count("updated"),
    skipped: count("skipped") + count("conflict"),
  };
}

export type { VaultConflictDto };
