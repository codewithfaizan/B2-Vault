import { z } from "zod";

export const jobStatus = z.enum(["QUEUED", "RUNNING", "SUCCEEDED", "FAILED", "CANCELLED"]);
export type JobStatusValue = z.infer<typeof jobStatus>;

export const listJobsQuery = z.object({
  status: jobStatus.optional(),
  type: z.string().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});

export interface JobStepDto {
  sequence: number;
  name: string;
  attempt: number;
  status: "RUNNING" | "SUCCEEDED" | "FAILED";
  errorCode: string | null;
  errorMessage: string | null;
  output: unknown;
  startedAt: string;
  finishedAt: string | null;
}

export interface JobDto {
  id: string;
  type: string;
  status: JobStatusValue;
  attempts: number;
  maxAttempts: number;
  errorCode: string | null;
  errorMessage: string | null;
  cancelRequested: boolean;
  progress: { completedSteps: number; totalSteps: number };
  input: unknown;
  output: unknown;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  runAfter: string;
  steps?: JobStepDto[];
}
