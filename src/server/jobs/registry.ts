import type { JobHandler, JobState } from "./types";

const handlers = new Map<string, JobHandler<unknown, JobState>>();

export function registerJobHandler<I, S extends JobState>(handler: JobHandler<I, S>): void {
  handlers.set(handler.type, handler as unknown as JobHandler<unknown, JobState>);
}

export function getJobHandler(type: string): JobHandler<unknown, JobState> | undefined {
  return handlers.get(type);
}

export function registeredJobTypes(): string[] {
  return [...handlers.keys()];
}
