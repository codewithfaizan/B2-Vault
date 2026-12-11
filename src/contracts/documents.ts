import { z } from "zod";
import { uuid } from "./common";

export const documentKind = z.enum(["SYLLABUS", "TEXTBOOK", "PAST_PAPER", "NOTES", "OTHER"]);
export const documentStatus = z.enum([
  "QUEUED",
  "PROCESSING",
  "READY",
  "FAILED",
  "NEEDS_OCR",
  "ENCRYPTED",
  "UNSUPPORTED",
]);
export type DocumentKind = z.infer<typeof documentKind>;
export type DocumentStatus = z.infer<typeof documentStatus>;

export const uploadMetaInput = z.object({
  kind: documentKind.default("OTHER"),
  examId: uuid.optional(),
  title: z.string().trim().min(1).max(200).optional(),
});

export const listDocumentsQuery = z.object({
  examId: uuid.optional(),
  kind: documentKind.optional(),
  status: documentStatus.optional(),
});

export const searchQuery = z.object({
  q: z.string().trim().min(1, { error: "Enter a search term" }).max(300),
  examId: uuid.optional(),
  documentId: uuid.optional(),
  kind: documentKind.optional(),
  limit: z.coerce.number().int().min(1).max(50).default(10),
});
export type SearchQuery = z.infer<typeof searchQuery>;

export const chunksQuery = z.object({
  offset: z.coerce.number().int().min(0).default(0),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  around: uuid.optional(),
});

export interface DocumentDto {
  id: string;
  title: string;
  originalFilename: string;
  kind: DocumentKind;
  mimeType: string;
  sizeBytes: number;
  status: DocumentStatus;
  errorCode: string | null;
  errorMessage: string | null;
  pageCount: number | null;
  chunkCount: number;
  examId: string | null;
  outdated: boolean;
  metadata: Record<string, unknown>;
  createdAt: string;
  processedAt: string | null;
  latestJob: { id: string; status: string; attempts: number } | null;
}

export interface SearchResultDto {
  chunkId: string;
  documentId: string;
  documentTitle: string;
  documentKind: DocumentKind;
  pageStart: number | null;
  pageEnd: number | null;
  headingPath: string;
  /** Text with matches wrapped in ⟦ ⟧ markers (render as text, never as HTML). */
  snippet: string;
  score: number;
  matchType: "fulltext" | "substring";
}

export interface ChunkDto {
  id: string;
  documentId: string;
  ordinal: number;
  pageStart: number | null;
  pageEnd: number | null;
  headingPath: string;
  text: string;
}

export const HIGHLIGHT_START = "⟦";
export const HIGHLIGHT_END = "⟧";
