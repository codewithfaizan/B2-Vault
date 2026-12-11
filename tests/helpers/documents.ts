import { POST as uploadRoute } from "@/app/api/documents/route";
import type { DocumentDto } from "@/contracts/documents";
import { drainJobs } from "@/server/jobs/drain";
import { call } from "./api";

export async function uploadFile(
  cookie: string,
  filename: string,
  bytes: Uint8Array,
  fields: Record<string, string> = {},
) {
  const form = new FormData();
  form.set("file", new File([Buffer.from(bytes)], filename));
  for (const [k, v] of Object.entries(fields)) form.set(k, v);
  return call<{
    data: DocumentDto;
    error?: { code: string; message: string; details?: { documentId?: string } };
  }>(uploadRoute, { method: "POST", cookie, rawBody: form });
}

/** Runs queued jobs synchronously, as the worker would. */
export async function processQueue(budgetMs = 60_000) {
  return drainJobs({ budgetMs, workerId: "test-worker", types: ["document.process"] });
}

/** Runs one specific job to completion, as the worker would. */
export async function runJob(jobId: string, budgetMs = 60_000) {
  return drainJobs({ budgetMs, workerId: "test-worker", jobId });
}
