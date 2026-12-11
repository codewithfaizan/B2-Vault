import { createHash } from "node:crypto";
import { z } from "zod";
import type { DocumentStatus, Prisma } from "@/generated/prisma/client";
import { chunkBlocks } from "@/server/domain/documents/chunking";
import { extractDocument } from "@/server/documents/extract";
import { LIMITS, PARSER_VERSION } from "@/server/documents/types";
import { JobCancelledError, JobTerminalError, type JobHandler } from "@/server/jobs/types";
import { getStorage } from "@/server/storage";
import { StorageError } from "@/server/storage/types";
import { DOCUMENT_JOB } from "./service";

const input = z.object({ documentId: z.uuid() });
type State = { output?: Record<string, unknown> };

/**
 * document.process: prepare → extract_and_index.
 * Extraction is deterministic, so a retry simply re-extracts; the chunk write is a single
 * transaction (delete + insert) holding a row lock on the document, which also detects a
 * document deleted mid-processing.
 */
export const documentProcessHandler: JobHandler<z.infer<typeof input>, State> = {
  type: DOCUMENT_JOB,
  input,
  maxAttempts: 3,
  steps: [
    {
      name: "prepare",
      async run({ db, job, input }) {
        const { count } = await db.document.updateMany({
          where: { id: input.documentId, userId: job.userId },
          data: { status: "PROCESSING", errorCode: null, errorMessage: null },
        });
        if (count === 0) throw new JobCancelledError("Document was deleted before processing");
        return { output: { documentId: input.documentId } };
      },
    },
    {
      name: "extract_and_index",
      timeoutMs: 4 * 60_000,
      async run({ db, job, input, log }) {
        const doc = await db.document.findFirst({ where: { id: input.documentId, userId: job.userId } });
        if (!doc) throw new JobCancelledError("Document was deleted during processing");

        let bytes: Uint8Array;
        try {
          bytes = await getStorage().get(doc.storageKey);
        } catch (e) {
          if (e instanceof StorageError && e.kind === "not_found") {
            throw new JobTerminalError(
              "STORAGE_OBJECT_MISSING",
              "The uploaded file is missing from storage. Please upload it again.",
            );
          }
          throw e; // unavailable/permission → retry with backoff
        }

        const started = Date.now();
        const extraction = await extractDocument(bytes, doc.mimeType);
        const terminalStatus: Record<string, DocumentStatus> = {
          NEEDS_OCR: "NEEDS_OCR",
          ENCRYPTED: "ENCRYPTED",
          FAILED: "FAILED",
          UNSUPPORTED: "UNSUPPORTED",
        };

        if (extraction.status !== "OK") {
          await db.document.updateMany({
            where: { id: doc.id },
            data: {
              status: terminalStatus[extraction.status]!,
              errorCode: extraction.errorCode,
              errorMessage: extraction.errorMessage,
              pageCount: extraction.pageCount,
              metadata: extraction.metadata as Prisma.InputJsonValue,
              parserVersion: PARSER_VERSION,
              processedAt: new Date(),
              chunkCount: 0,
            },
          });
          await db.documentChunk.deleteMany({ where: { documentId: doc.id } });
          log.info("document not indexable", {
            documentId: doc.id,
            status: extraction.status,
            code: extraction.errorCode,
          });
          return {
            state: {
              output: { documentId: doc.id, status: extraction.status, errorCode: extraction.errorCode },
            },
          };
        }

        const chunks = chunkBlocks(extraction.blocks);
        if (chunks.length === 0) throw new JobTerminalError("EMPTY_EXTRACTION", "No text could be extracted");
        if (chunks.length > LIMITS.maxChunks)
          throw new JobTerminalError("DOCUMENT_TOO_LARGE", "This document is too large to index");
        const charCount = chunks.reduce((n, c) => n + c.charCount, 0);

        await db.$transaction(
          async (tx) => {
            const locked = await tx.$queryRaw<
              Array<{ id: string }>
            >`SELECT id FROM "Document" WHERE id = ${doc.id} FOR UPDATE`;
            if (locked.length === 0) throw new JobCancelledError("Document was deleted during processing");
            await tx.documentChunk.deleteMany({ where: { documentId: doc.id } });
            for (let i = 0; i < chunks.length; i += 500) {
              await tx.documentChunk.createMany({
                data: chunks.slice(i, i + 500).map((c) => ({
                  documentId: doc.id,
                  userId: doc.userId,
                  ordinal: c.ordinal,
                  pageStart: c.pageStart,
                  pageEnd: c.pageEnd,
                  headingPath: c.headingPath.slice(0, 1000),
                  text: c.text,
                  charCount: c.charCount,
                  contentHash: createHash("sha256").update(c.text).digest("hex"),
                })),
              });
            }
            await tx.document.update({
              where: { id: doc.id },
              data: {
                status: "READY",
                errorCode: null,
                errorMessage: null,
                pageCount: extraction.pageCount,
                chunkCount: chunks.length,
                charCount,
                metadata: extraction.metadata as Prisma.InputJsonValue,
                parserVersion: PARSER_VERSION,
                processedAt: new Date(),
              },
            });
          },
          { timeout: 120_000, maxWait: 10_000 },
        );
        const output = {
          documentId: doc.id,
          status: "READY",
          chunks: chunks.length,
          pages: extraction.pageCount,
          ms: Date.now() - started,
        };
        log.info("document indexed", output);
        return { state: { output }, output };
      },
    },
  ],
  async onFinalFailure({ db, userId, input, errorCode, errorMessage }) {
    await db.document.updateMany({
      where: { id: input.documentId, userId },
      data: { status: "FAILED", errorCode, errorMessage: errorMessage.slice(0, 500) },
    });
  },
};
