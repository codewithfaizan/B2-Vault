import { z } from "zod";
import { trimmed, uuid } from "./common";

const fmValue = z.union([
  z.string().max(1000),
  z.number(),
  z.boolean(),
  z.array(z.string().max(300)).max(50),
]);
export const frontmatterSchema = z
  .record(z.string().regex(/^[A-Za-z][\w-]{0,39}$/, { error: "Invalid front matter key" }), fmValue)
  .refine((r) => Object.keys(r).length <= 30, { error: "Too many front matter keys" });

export const createNoteInput = z.object({
  title: trimmed(1, 200),
  body: z.string().max(200_000).default(""),
  examId: uuid.nullable().optional(),
  topicId: uuid.nullable().optional(),
  frontmatter: frontmatterSchema.default({}),
});
export type CreateNoteInput = z.infer<typeof createNoteInput>;

export const updateNoteInput = z
  .object({
    title: trimmed(1, 200).optional(),
    body: z.string().max(200_000).optional(),
    frontmatter: frontmatterSchema.optional(),
    topicId: uuid.nullable().optional(),
    expectedVersion: z.number().int().min(1),
  })
  .refine((v) => Object.keys(v).some((k) => k !== "expectedVersion"), { error: "No changes provided" });
export type UpdateNoteInput = z.infer<typeof updateNoteInput>;

export const listNotesQuery = z.object({
  examId: uuid.optional(),
  topicId: uuid.optional(),
  q: z.string().trim().max(200).optional(),
  source: z.enum(["MANUAL", "GENERATED", "IMPORTED"]).optional(),
});

export interface NoteSummaryDto {
  id: string;
  title: string;
  slug: string;
  examId: string | null;
  topicId: string | null;
  source: "MANUAL" | "GENERATED" | "IMPORTED";
  version: number;
  updatedAt: string;
  excerpt: string;
}

export interface NoteDto extends NoteSummaryDto {
  body: string;
  frontmatter: Record<string, unknown>;
  createdAt: string;
}

export interface NoteVersionDto {
  version: number;
  title: string;
  body: string;
  contentHash: string;
  createdAt: string;
}

export const memoryCategory = z.enum([
  "USER_PREFERENCE",
  "LEARNING_PROFILE",
  "LEARNING_HISTORY",
  "PROJECT_CONTEXT",
  "AGENT_HISTORY",
]);

export const upsertMemoryInput = z.object({
  category: memoryCategory,
  key: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .regex(/^[\p{L}\p{N}][\p{L}\p{N} _.:-]*$/u, { error: "Use letters, numbers, spaces, . _ : -" }),
  value: trimmed(1, 2000),
});
export type UpsertMemoryInput = z.infer<typeof upsertMemoryInput>;

export const updateMemoryInput = z.object({ value: trimmed(1, 2000) });

export interface MemoryItemDto {
  id: string;
  category: z.infer<typeof memoryCategory>;
  key: string;
  value: string;
  source: "USER" | "SYSTEM" | "AGENT";
  createdAt: string;
  updatedAt: string;
}

export const listMemoryQuery = z.object({ category: memoryCategory.optional() });

export const restoreNoteInput = z.object({
  version: z.number().int().min(1),
  expectedVersion: z.number().int().min(1),
});

// ── Obsidian / Markdown exchange ────────────────────────────────────────────

export const exportQuery = z.object({ examId: uuid.optional() });

export const vaultSyncInput = z.object({
  examId: uuid.optional(),
  /** Explicit decisions for files reported as conflicts by an earlier sync. */
  resolutions: z
    .array(
      z.object({
        path: z.string().min(1).max(400),
        /** overwrite: replace the vault file; import: take the vault's edits into the note first. */
        action: z.enum(["overwrite", "import"]),
      }),
    )
    .max(500)
    .default([]),
});
export type VaultSyncInput = z.infer<typeof vaultSyncInput>;

export interface VaultConflictDto {
  path: string;
  reason: "modified_in_vault" | "not_created_by_app" | "symlink";
  /** True when the file is a note this app exported, so its edits can be imported. */
  importable: boolean;
}

export interface VaultSyncResultDto {
  root: string;
  written: string[];
  unchanged: string[];
  imported: string[];
  conflicts: VaultConflictDto[];
}

export interface VaultStatusDto {
  configured: boolean;
  /** Only the folder name is shown; the absolute path stays on the server. */
  folder: string | null;
  lastSyncedAt: string | null;
  trackedFiles: number;
}

export interface ImportFileResultDto {
  path: string;
  status: "created" | "updated" | "unchanged" | "skipped" | "conflict";
  noteId: string | null;
  documentId: string | null;
  message: string | null;
}

export interface ImportResultDto {
  files: ImportFileResultDto[];
  created: number;
  updated: number;
  skipped: number;
}
