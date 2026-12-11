import { createHash, randomUUID } from "node:crypto";
import type { ChunkDto, DocumentDto, DocumentKind, DocumentStatus } from "@/contracts/documents";
import type { AgentJob, Document } from "@/generated/prisma/client";
import { getEnv } from "@/server/config/env";
import type { Db, DbOrTx } from "@/server/db/client";
import { isUniqueViolation } from "@/server/db/errors";
import { PARSER_VERSION } from "@/server/documents/types";
import { detectFileType, sanitizeFilename } from "@/server/documents/validation";
import { enforceRateLimit } from "@/server/http/rate-limit";
import { AppError, notFound } from "@/server/http/errors";
import { enqueueJob } from "@/server/jobs/queue";
import { scheduleDrain } from "@/server/jobs/schedule";
import { audit } from "@/server/modules/audit/service";
import { logger } from "@/server/observability/logger";
import type { StoragePort } from "@/server/storage";
import { StorageError } from "@/server/storage/types";

export const DOCUMENT_JOB = "document.process";

export function toDocumentDto(d: Document, latestJob?: AgentJob | null): DocumentDto {
  return {
    id: d.id,
    title: d.title,
    originalFilename: d.originalFilename,
    kind: d.kind,
    mimeType: d.mimeType,
    sizeBytes: d.sizeBytes,
    status: d.status,
    errorCode: d.errorCode,
    errorMessage: d.errorMessage,
    pageCount: d.pageCount,
    chunkCount: d.chunkCount,
    examId: d.examId,
    outdated: d.status === "READY" && d.parserVersion !== PARSER_VERSION,
    metadata: (d.metadata ?? {}) as Record<string, unknown>,
    createdAt: d.createdAt.toISOString(),
    processedAt: d.processedAt?.toISOString() ?? null,
    latestJob: latestJob
      ? { id: latestJob.id, status: latestJob.status, attempts: latestJob.attempts }
      : null,
  };
}

export interface UploadInput {
  filename: string;
  bytes: Uint8Array;
  kind: DocumentKind;
  examId?: string;
  title?: string;
}

/**
 * Validates, de-duplicates, stores and queues a document. Storage is written first; if the
 * database write then fails, the stored object is removed (compensation) so nothing is orphaned.
 */
export async function uploadDocument(
  db: Db,
  storage: StoragePort,
  userId: string,
  input: UploadInput,
  /** Bulk callers (Markdown import) are rate-limited as a whole instead of per file. */
  opts: { skipRateLimit?: boolean } = {},
): Promise<DocumentDto> {
  const env = getEnv();
  if (!opts.skipRateLimit) await enforceRateLimit(db, userId, "document.upload");
  if (input.bytes.length > env.UPLOAD_MAX_BYTES) {
    throw new AppError(
      "PAYLOAD_TOO_LARGE",
      `Files are limited to ${Math.round(env.UPLOAD_MAX_BYTES / 1024 / 1024)} MB`,
    );
  }
  const filename = sanitizeFilename(input.filename);
  const type = detectFileType(filename, input.bytes);
  if (
    input.examId &&
    !(await db.exam.findFirst({ where: { id: input.examId, userId }, select: { id: true } }))
  ) {
    throw notFound("Exam");
  }
  const contentHash = createHash("sha256").update(input.bytes).digest("hex");
  const duplicate = await db.document.findFirst({
    where: { userId, contentHash },
    select: { id: true, title: true },
  });
  if (duplicate) {
    throw new AppError("DUPLICATE", `This file was already uploaded as "${duplicate.title}"`, {
      documentId: duplicate.id,
    });
  }

  const id = randomUUID();
  const storageKey = `${userId}/${id}`;
  try {
    await storage.put(storageKey, input.bytes, type.mimeType);
  } catch (e) {
    logger.error("storage write failed", { error: e, documentId: id });
    throw new AppError(
      "SERVICE_UNAVAILABLE",
      "File storage is unavailable. Please try again later.",
      undefined,
      { cause: e },
    );
  }

  try {
    const { doc, job } = await db.$transaction(async (tx) => {
      const doc = await tx.document.create({
        data: {
          id,
          userId,
          examId: input.examId ?? null,
          kind: input.kind,
          title: input.title ?? filename.replace(/\.[^.]+$/, ""),
          originalFilename: filename,
          mimeType: type.mimeType,
          sizeBytes: input.bytes.length,
          contentHash,
          storageKey,
          status: "QUEUED",
        },
      });
      const { job } = await enqueueJob(tx, {
        userId,
        type: DOCUMENT_JOB,
        input: { documentId: id },
        idempotencyKey: `${DOCUMENT_JOB}:${id}:0`,
      });
      await audit(tx, {
        userId,
        action: "document.upload",
        resourceType: "Document",
        resourceId: id,
        metadata: { kind: input.kind, sizeBytes: input.bytes.length },
      });
      return { doc, job };
    });
    scheduleDrain({ jobId: job.id });
    return toDocumentDto(doc, job);
  } catch (e) {
    await storage
      .delete(storageKey)
      .catch((err) => logger.warn("compensating delete failed", { error: err, documentId: id }));
    if (isUniqueViolation(e)) throw new AppError("DUPLICATE", "This file was already uploaded");
    throw e;
  }
}

async function latestJobs(db: DbOrTx, userId: string, documentIds: string[]): Promise<Map<string, AgentJob>> {
  if (!documentIds.length) return new Map();
  const jobs = await db.agentJob.findMany({
    where: {
      userId,
      type: DOCUMENT_JOB,
      OR: documentIds.map((id) => ({ input: { path: ["documentId"], equals: id } })),
    },
    orderBy: { createdAt: "desc" },
  });
  const map = new Map<string, AgentJob>();
  for (const j of jobs) {
    const docId = (j.input as { documentId?: string }).documentId;
    if (docId && !map.has(docId)) map.set(docId, j);
  }
  return map;
}

export async function listDocuments(
  db: DbOrTx,
  userId: string,
  filter: { examId?: string; kind?: DocumentKind; status?: DocumentStatus },
): Promise<DocumentDto[]> {
  const docs = await db.document.findMany({
    where: { userId, ...filter },
    orderBy: { createdAt: "desc" },
    take: 500,
  });
  const jobs = await latestJobs(
    db,
    userId,
    docs.map((d) => d.id),
  );
  return docs.map((d) => toDocumentDto(d, jobs.get(d.id)));
}

export async function requireDocument(db: DbOrTx, userId: string, id: string): Promise<Document> {
  const d = await db.document.findFirst({ where: { id, userId } });
  if (!d) throw notFound("Document");
  return d;
}

export async function getDocument(db: DbOrTx, userId: string, id: string): Promise<DocumentDto> {
  const d = await requireDocument(db, userId, id);
  return toDocumentDto(d, (await latestJobs(db, userId, [id])).get(id));
}

/** Deletes the document (chunks cascade), cancels its pending jobs and removes the stored file. */
export async function deleteDocument(
  db: Db,
  storage: StoragePort,
  userId: string,
  id: string,
): Promise<void> {
  const doc = await requireDocument(db, userId, id);
  await db.$transaction(async (tx) => {
    await tx.document.delete({ where: { id } });
    await tx.agentJob.updateMany({
      where: { userId, type: DOCUMENT_JOB, status: "QUEUED", input: { path: ["documentId"], equals: id } },
      data: { status: "CANCELLED", finishedAt: new Date(), errorCode: "DOCUMENT_DELETED" },
    });
    await tx.agentJob.updateMany({
      where: { userId, type: DOCUMENT_JOB, status: "RUNNING", input: { path: ["documentId"], equals: id } },
      data: { cancelRequestedAt: new Date() },
    });
    await audit(tx, { userId, action: "document.delete", resourceType: "Document", resourceId: id });
  });
  try {
    await storage.delete(doc.storageKey);
  } catch (e) {
    // The row is gone, so the file is unreachable; log for operator cleanup rather than failing the request.
    logger.warn("stored file could not be deleted", {
      documentId: id,
      error: e instanceof StorageError ? e.kind : e,
    });
  }
}

/** Re-queues processing (after a failure or a parser upgrade). Idempotent while a run is pending. */
export async function reprocessDocument(db: Db, userId: string, id: string): Promise<DocumentDto> {
  const doc = await requireDocument(db, userId, id);
  const active = await db.agentJob.findFirst({
    where: {
      userId,
      type: DOCUMENT_JOB,
      status: { in: ["QUEUED", "RUNNING"] },
      input: { path: ["documentId"], equals: id },
    },
  });
  if (active) return toDocumentDto(doc, active);
  const runs = await db.agentJob.count({
    where: { userId, type: DOCUMENT_JOB, input: { path: ["documentId"], equals: id } },
  });
  const { job } = await db.$transaction(async (tx) => {
    await tx.document.update({
      where: { id },
      data: { status: "QUEUED", errorCode: null, errorMessage: null },
    });
    await audit(tx, { userId, action: "document.reprocess", resourceType: "Document", resourceId: id });
    return enqueueJob(tx, {
      userId,
      type: DOCUMENT_JOB,
      input: { documentId: id },
      idempotencyKey: `${DOCUMENT_JOB}:${id}:${runs}`,
    });
  });
  scheduleDrain({ jobId: job.id });
  return getDocument(db, userId, id);
}

export async function listChunks(
  db: DbOrTx,
  userId: string,
  documentId: string,
  opts: { offset: number; limit: number; around?: string },
): Promise<{ total: number; chunks: ChunkDto[] }> {
  await requireDocument(db, userId, documentId);
  let offset = opts.offset;
  if (opts.around) {
    const target = await db.documentChunk.findFirst({
      where: { id: opts.around, documentId, userId },
      select: { ordinal: true },
    });
    if (target) offset = Math.max(0, target.ordinal - Math.floor(opts.limit / 2));
  }
  const [total, rows] = await Promise.all([
    db.documentChunk.count({ where: { documentId, userId } }),
    db.documentChunk.findMany({
      where: { documentId, userId },
      orderBy: { ordinal: "asc" },
      skip: offset,
      take: opts.limit,
      select: {
        id: true,
        documentId: true,
        ordinal: true,
        pageStart: true,
        pageEnd: true,
        headingPath: true,
        text: true,
      },
    }),
  ]);
  return { total, chunks: rows };
}
