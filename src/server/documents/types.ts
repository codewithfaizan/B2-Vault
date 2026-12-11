import type { Block } from "@/server/domain/documents/blocks";

/** Bump when extraction/chunking changes; documents with an older version can be reprocessed. */
export const PARSER_VERSION = "2026.12.1";

export const LIMITS = {
  maxPages: 3000,
  maxChars: 15_000_000,
  maxChunks: 25_000,
};

export type ExtractionStatus = "OK" | "NEEDS_OCR" | "ENCRYPTED" | "FAILED" | "UNSUPPORTED";

export interface Extraction {
  status: ExtractionStatus;
  errorCode?: string;
  errorMessage?: string;
  pageCount: number | null;
  blocks: Block[];
  metadata: Record<string, string | number | boolean | string[]>;
}

export type DocumentFormat = "pdf" | "markdown" | "text";

export function failed(errorCode: string, errorMessage: string, pageCount: number | null = null): Extraction {
  return { status: "FAILED", errorCode, errorMessage, pageCount, blocks: [], metadata: {} };
}
