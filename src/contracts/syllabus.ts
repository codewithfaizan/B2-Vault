import { z } from "zod";
import { trimmed, uuid } from "./common";

const weight = z.number().min(0).max(100).nullable();

export const createSubjectInput = z.object({
  name: trimmed(1, 120),
  officialWeight: weight.optional(),
  position: z.number().int().min(0).max(10_000).optional(),
});
export const updateSubjectInput = createSubjectInput.partial().refine((v) => Object.keys(v).length > 0, {
  error: "No changes provided",
});

export const topicFields = {
  title: trimmed(1, 200),
  description: z.string().trim().max(4000).optional(),
  learningObjectives: z.array(trimmed(1, 300)).max(30).optional(),
  officialWeight: weight.optional(),
  estimatedMinutes: z.number().int().min(5).max(10_000).optional(),
  difficulty: z.number().int().min(1).max(5).optional(),
  position: z.number().int().min(0).max(100_000).optional(),
};

export const createTopicInput = z.object({ ...topicFields, parentId: uuid.nullable().optional() });
export const updateTopicInput = z
  .object({
    ...topicFields,
    title: topicFields.title.optional(),
    mastery: z.number().min(0).max(1).optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { error: "No changes provided" });

export const setPrerequisitesInput = z.object({
  prerequisiteIds: z
    .array(uuid)
    .max(50)
    .refine((ids) => new Set(ids).size === ids.length, {
      error: "Duplicate prerequisite ids",
    }),
});

export type CreateSubjectInput = z.infer<typeof createSubjectInput>;
export type UpdateSubjectInput = z.infer<typeof updateSubjectInput>;
export type CreateTopicInput = z.infer<typeof createTopicInput>;
export type UpdateTopicInput = z.infer<typeof updateTopicInput>;

export interface SubjectDto {
  id: string;
  examId: string;
  name: string;
  officialWeight: number | null;
  position: number;
  topicCount: number;
}

export interface TopicDto {
  id: string;
  examId: string;
  subjectId: string;
  parentId: string | null;
  title: string;
  description: string;
  learningObjectives: string[];
  officialWeight: number | null;
  estimatedMinutes: number;
  difficulty: number;
  position: number;
  source: "MANUAL" | "EXTRACTED" | "AI_SUGGESTED";
  mastery: number;
  prerequisiteIds: string[];
}

export interface SyllabusDto {
  examId: string;
  subjects: Array<SubjectDto & { topics: TopicDto[] }>;
}
