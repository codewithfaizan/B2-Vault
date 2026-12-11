import type { z } from "zod";
import type { Db } from "@/server/db/client";
import type { Logger } from "@/server/observability/logger";

export type JobState = Record<string, unknown>;

export interface StepContext<I, S extends JobState> {
  job: { id: string; userId: string; type: string; attempt: number };
  input: I;
  /** Accumulated, persisted checkpoint state from previous steps (keep it small). */
  state: S;
  db: Db;
  log: Logger;
  signal: AbortSignal;
}

export interface StepResult<S extends JobState> {
  /** Merged into the job checkpoint after the step succeeds. */
  state?: Partial<S>;
  /** Small, non-sensitive summary recorded on the step row (counts, ids, codes). */
  output?: Record<string, unknown>;
}

export interface JobStep<I, S extends JobState> {
  name: string;
  timeoutMs?: number;
  run(ctx: StepContext<I, S>): Promise<StepResult<S> | void>;
}

export interface JobHandler<I = unknown, S extends JobState = JobState> {
  type: string;
  input: z.ZodType<I>;
  maxAttempts?: number;
  steps: JobStep<I, S>[];
  /** Builds the job's final output from the checkpoint state (default: state.output). */
  output?(state: S): Record<string, unknown> | undefined;
  /** Called once when the job fails permanently (retries exhausted or terminal error). */
  onFinalFailure?(ctx: {
    db: Db;
    userId: string;
    input: I;
    errorCode: string;
    errorMessage: string;
  }): Promise<void>;
  /** Called when the job is cancelled. */
  onCancelled?(ctx: { db: Db; userId: string; input: I; reason: string }): Promise<void>;
}

/** Thrown by steps to stop the job as CANCELLED (e.g. the target resource was deleted). */
export class JobCancelledError extends Error {
  constructor(reason: string) {
    super(reason);
    this.name = "JobCancelledError";
  }
}

/** Thrown by steps for failures that retrying cannot fix. */
export class JobTerminalError extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "JobTerminalError";
  }
}
