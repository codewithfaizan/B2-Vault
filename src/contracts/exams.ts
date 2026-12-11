import { z } from "zod";
import { dateOnly, trimmed, weekdayMinutes } from "./common";

export const examStatus = z.enum(["ACTIVE", "COMPLETED", "ARCHIVED"]);

export const createExamInput = z.object({
  name: trimmed(1, 120),
  description: z.string().trim().max(2000).default(""),
  targetDate: dateOnly,
  weekdayMinutes: weekdayMinutes.optional(),
});
export type CreateExamInput = z.infer<typeof createExamInput>;

export const updateExamInput = z
  .object({
    expectedVersion: z.number().int().min(1),
    name: trimmed(1, 120).optional(),
    description: z.string().trim().max(2000).optional(),
    targetDate: dateOnly.optional(),
    status: examStatus.optional(),
    weekdayMinutes: z.union([weekdayMinutes, z.array(z.number()).length(0)]).optional(),
  })
  .refine((v) => Object.keys(v).some((k) => k !== "expectedVersion"), { error: "No changes provided" });
export type UpdateExamInput = z.infer<typeof updateExamInput>;

export const listExamsQuery = z.object({ status: examStatus.optional() });

export interface ExamDto {
  id: string;
  name: string;
  description: string;
  targetDate: string;
  status: z.infer<typeof examStatus>;
  weekdayMinutes: number[];
  version: number;
  daysRemaining: number;
  counts: { subjects: number; topics: number; documents: number };
  createdAt: string;
  updatedAt: string;
}
