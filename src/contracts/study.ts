import { z } from "zod";
import { uuid } from "./common";

export const startSessionInput = z.object({
  examId: uuid.optional(),
  topicId: uuid.optional(),
  taskId: uuid.optional(),
});

export const finishSessionInput = z.object({
  action: z.enum(["complete", "abandon"]),
  /** Optional override; otherwise computed from start/end times (capped at 24h). */
  durationMinutes: z.number().int().min(0).max(1440).optional(),
  focusRating: z.number().int().min(1).max(5).optional(),
  notes: z.string().trim().max(4000).optional(),
});

export const listSessionsQuery = z.object({
  examId: uuid.optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

export type StartSessionInput = z.infer<typeof startSessionInput>;
export type FinishSessionInput = z.infer<typeof finishSessionInput>;

export interface StudySessionDto {
  id: string;
  examId: string | null;
  topicId: string | null;
  taskId: string | null;
  status: "ACTIVE" | "COMPLETED" | "ABANDONED";
  startedAt: string;
  endedAt: string | null;
  durationMinutes: number | null;
  focusRating: number | null;
  notes: string;
}
