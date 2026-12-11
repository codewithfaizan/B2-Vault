import { z } from "zod";
import { dateOnly, trimmed, uuid } from "./common";

export const taskKind = z.enum(["LEARN", "PRACTICE", "REVISE", "MOCK_EXAM"]);
export const taskStatus = z.enum(["PENDING", "DONE", "SKIPPED"]);
export const feasibility = z.enum(["FEASIBLE", "TIGHT", "INFEASIBLE"]);
export const planReason = z.enum(["INITIAL", "REGENERATED", "ADAPTED", "DATE_CHANGED"]);

export const generatePlanInput = z.object({
  /** Make the new version active immediately (default: only when no version is active yet). */
  activate: z.boolean().optional(),
});
export type GeneratePlanInput = z.infer<typeof generatePlanInput>;

export const updateTaskInput = z.object({
  status: taskStatus,
  actualMinutes: z.number().int().min(0).max(1440).optional(),
});
export type UpdateTaskInput = z.infer<typeof updateTaskInput>;

export const listTasksQuery = z.object({
  examId: uuid.optional(),
  from: dateOnly.optional(),
  to: dateOnly.optional(),
  status: taskStatus.optional(),
  /** Include overdue pending tasks before `from`. */
  includeOverdue: z.enum(["true", "false"]).optional(),
});
export type ListTasksQuery = z.infer<typeof listTasksQuery>;

export interface PlanWarningDto {
  code: string;
  message: string;
  topicIds?: string[];
}

export interface StudyTaskDto {
  id: string;
  versionId: string;
  examId: string;
  examName?: string;
  topicId: string | null;
  topicTitle: string | null;
  scheduledDate: string;
  kind: z.infer<typeof taskKind>;
  plannedMinutes: number;
  position: number;
  title: string;
  rationale: string;
  status: z.infer<typeof taskStatus>;
  completedAt: string | null;
  actualMinutes: number | null;
}

export interface PlanVersionDto {
  id: string;
  planId: string;
  examId: string;
  versionNumber: number;
  reason: z.infer<typeof planReason>;
  isActive: boolean;
  plannerVersion: string;
  startDate: string;
  targetDate: string;
  feasibility: z.infer<typeof feasibility>;
  requiredMinutes: number;
  availableMinutes: number;
  scheduledMinutes: number;
  summary: string;
  warnings: PlanWarningDto[];
  unscheduledTopicIds: string[];
  aiExplanation: string | null;
  createdAt: string;
  taskCount: number;
  doneCount: number;
}

export interface PlanVersionDetailDto extends PlanVersionDto {
  tasks: StudyTaskDto[];
}

export interface PlanDto {
  examId: string;
  planId: string | null;
  activeVersion: PlanVersionDetailDto | null;
  versions: PlanVersionDto[];
}

export interface GeneratePlanResultDto {
  version: PlanVersionDetailDto;
  /** False when an identical plan already existed (de-duplicated by input hash). */
  created: boolean;
}

export interface AgendaDto {
  today: string;
  tasks: StudyTaskDto[];
}

// ── Syllabus extraction (preview) and import ────────────────────────────────

const draftTopicBase = z.object({
  title: trimmed(1, 200),
  description: z.string().trim().max(1000).default(""),
  officialWeight: z.number().min(0).max(100).nullable().default(null),
  estimatedMinutes: z.number().int().min(5).max(10_000).optional(),
  difficulty: z.number().int().min(1).max(5).optional(),
});

export const syllabusDraftSchema = z.object({
  subjects: z
    .array(
      z.object({
        name: trimmed(1, 120),
        officialWeight: z.number().min(0).max(100).nullable().default(null),
        topics: z
          .array(draftTopicBase.extend({ children: z.array(draftTopicBase).max(60).default([]) }))
          .max(150),
      }),
    )
    .min(1)
    .max(30),
});
export type SyllabusDraftInput = z.infer<typeof syllabusDraftSchema>;

export const extractSyllabusInput = z.object({
  documentId: uuid,
  method: z.enum(["deterministic", "ai"]).default("deterministic"),
});

export const importSyllabusInput = syllabusDraftSchema.extend({
  source: z.enum(["EXTRACTED", "AI_SUGGESTED", "MANUAL"]).default("EXTRACTED"),
});
export type ImportSyllabusInput = z.infer<typeof importSyllabusInput>;

export interface SyllabusPreviewDto {
  documentId: string;
  method: "deterministic" | "ai";
  draft: SyllabusDraftInput;
  stats: { subjects: number; topics: number; existingMatches: number };
  warnings: string[];
  aiRequestId: string | null;
}

export interface SyllabusImportResultDto {
  subjectsCreated: number;
  topicsCreated: number;
  skippedDuplicates: number;
}
