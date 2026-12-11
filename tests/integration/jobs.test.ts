import { describe, expect, it } from "vitest";
import { z } from "zod";
import { GET as drainGet, POST as drainPost } from "@/app/api/jobs/drain/route";
import { POST as cancelRoute } from "@/app/api/jobs/[id]/cancel/route";
import { GET as getJobRoute } from "@/app/api/jobs/[id]/route";
import { POST as retryRoute } from "@/app/api/jobs/[id]/retry/route";
import { GET as listJobsRoute } from "@/app/api/jobs/route";
import type { JobDto } from "@/contracts/jobs";
import { resetEnvCache } from "@/server/config/env";
import { getDb } from "@/server/db/client";
import { AppError } from "@/server/http/errors";
import { drainJobs } from "@/server/jobs/drain";
import { claimNextJob, enqueueJob, requestCancel } from "@/server/jobs/queue";
import { registerJobHandler } from "@/server/jobs/registry";
import { runClaimedJob } from "@/server/jobs/runner";
import { JobTerminalError } from "@/server/jobs/types";
import { call } from "../helpers/api";
import { createTestUser } from "../helpers/factories";

// Per-job execution counters observed by the test handlers.
const runs = new Map<string, Record<string, number>>();
const bump = (jobId: string, step: string) => {
  const r = runs.get(jobId) ?? {};
  r[step] = (r[step] ?? 0) + 1;
  runs.set(jobId, r);
  return r[step]!;
};
const behaviour = new Map<string, "ok" | "flaky" | "terminal" | "always-fail" | "slow">();
let finalFailures = 0;

registerJobHandler({
  type: "test.pipeline",
  input: z.object({ label: z.string() }),
  maxAttempts: 3,
  steps: [
    {
      name: "one",
      async run({ job }) {
        bump(job.id, "one");
        return { state: { fromOne: 41 } };
      },
    },
    {
      name: "two",
      async run({ job, input, state }) {
        const n = bump(job.id, "two");
        const mode = behaviour.get(input.label) ?? "ok";
        if (mode === "flaky" && n === 1) throw new AppError("SERVICE_UNAVAILABLE", "transient");
        if (mode === "always-fail") throw new Error("boom");
        if (mode === "terminal") throw new JobTerminalError("BAD_INPUT", "cannot be fixed by retrying");
        if (mode === "slow") await new Promise((r) => setTimeout(r, 300));
        return { state: { fromTwo: (state.fromOne as number) + 1 } };
      },
    },
    {
      name: "three",
      async run({ job, state }) {
        bump(job.id, "three");
        return { state: { output: { answer: state.fromTwo } } };
      },
    },
  ],
  async onFinalFailure() {
    finalFailures++;
  },
});

async function enqueue(userId: string, label: string, key = label) {
  return (await enqueueJob(getDb(), { userId, type: "test.pipeline", input: { label }, idempotencyKey: key }))
    .job;
}
const job = (id: string) => getDb().agentJob.findUniqueOrThrow({ where: { id } });
const skipBackoff = (id: string) =>
  getDb().agentJob.update({ where: { id }, data: { runAfter: new Date() } });

describe("persistent job runtime (FR-017)", () => {
  it("enqueue is idempotent per user + key", async () => {
    const u = await createTestUser("idemjob");
    const a = await enqueueJob(getDb(), {
      userId: u.id,
      type: "test.pipeline",
      input: { label: "x" },
      idempotencyKey: "k1",
    });
    const b = await enqueueJob(getDb(), {
      userId: u.id,
      type: "test.pipeline",
      input: { label: "x" },
      idempotencyKey: "k1",
    });
    expect(a.created).toBe(true);
    expect(b.created).toBe(false);
    expect(b.job.id).toBe(a.job.id);
    // Safe inside an enclosing transaction (no aborted-transaction error on conflict).
    await getDb().$transaction(async (tx) => {
      const c = await enqueueJob(tx, {
        userId: u.id,
        type: "test.pipeline",
        input: { label: "x" },
        idempotencyKey: "k1",
      });
      expect(c.created).toBe(false);
      await tx.auditEvent.create({ data: { action: "probe", actorType: "SYSTEM" } });
    });
  });

  it("runs steps in order, persists checkpoint state and output", async () => {
    const u = await createTestUser("order");
    const j = await enqueue(u.id, `ok-${u.id}`);
    await drainJobs({ budgetMs: 10_000, jobId: j.id });
    const done = await job(j.id);
    expect(done).toMatchObject({ status: "SUCCEEDED", attempts: 1, lockedBy: null });
    expect(done.output).toEqual({ answer: 42 });
    expect(runs.get(j.id)).toEqual({ one: 1, two: 1, three: 1 });
  });

  it("retries transient failures with backoff and resumes after the last completed step", async () => {
    const u = await createTestUser("flaky");
    const label = `flaky-${u.id}`;
    behaviour.set(label, "flaky");
    const j = await enqueue(u.id, label);
    const first = await drainJobs({ budgetMs: 10_000, jobId: j.id });
    expect(first.outcomes.RETRY_SCHEDULED).toBe(1);
    const waiting = await job(j.id);
    expect(waiting.status).toBe("QUEUED");
    expect(waiting.runAfter.getTime()).toBeGreaterThan(Date.now()); // backoff applied
    expect(await claimNextJob(getDb(), "w", { jobId: j.id })).toBeNull(); // not due yet
    await skipBackoff(j.id);
    await drainJobs({ budgetMs: 10_000, jobId: j.id });
    expect((await job(j.id)).status).toBe("SUCCEEDED");
    expect(runs.get(j.id)).toEqual({ one: 1, two: 2, three: 1 });
  });

  it("fails immediately on terminal errors and calls the final-failure hook once", async () => {
    const u = await createTestUser("terminal");
    const label = `terminal-${u.id}`;
    behaviour.set(label, "terminal");
    const before = finalFailures;
    const j = await enqueue(u.id, label);
    await drainJobs({ budgetMs: 10_000, jobId: j.id });
    expect(await job(j.id)).toMatchObject({ status: "FAILED", attempts: 1, errorCode: "BAD_INPUT" });
    expect(finalFailures).toBe(before + 1);
  });

  it("gives up after maxAttempts and records each failed step", async () => {
    const u = await createTestUser("exhaust");
    const label = `fail-${u.id}`;
    behaviour.set(label, "always-fail");
    const j = await enqueue(u.id, label);
    for (let i = 0; i < 3; i++) {
      await skipBackoff(j.id);
      await drainJobs({ budgetMs: 10_000, jobId: j.id });
    }
    const failed = await getDb().agentJob.findUniqueOrThrow({
      where: { id: j.id },
      include: { steps: true },
    });
    expect(failed).toMatchObject({ status: "FAILED", attempts: 3, errorCode: "UNEXPECTED_ERROR" });
    expect(failed.steps.filter((s) => s.name === "two" && s.status === "FAILED")).toHaveLength(3);
  });

  it("recovers a job whose worker crashed (E2E-011): lease expiry → reclaim → resume", async () => {
    const u = await createTestUser("crash");
    const j = await enqueue(u.id, `crash-${u.id}`);
    // Worker A claims and completes step "one", then dies (simulated: never finishes, lease expires).
    expect(await claimNextJob(getDb(), "worker-A", { jobId: j.id })).toBe(j.id);
    await getDb().agentJobStep.create({
      data: { jobId: j.id, sequence: 0, name: "one", attempt: 1, status: "SUCCEEDED" },
    });
    await getDb().agentJob.update({
      where: { id: j.id },
      data: { checkpoint: { fromOne: 41 }, lockedUntil: new Date(Date.now() - 1000) },
    });

    // Worker B picks it up from the checkpoint.
    expect(await claimNextJob(getDb(), "worker-B", { jobId: j.id })).toBe(j.id);
    expect(await runClaimedJob(getDb(), j.id, "worker-B")).toBe("SUCCEEDED");
    expect(runs.get(j.id)).toEqual({ two: 1, three: 1 }); // step one not repeated
    expect((await job(j.id)).output).toEqual({ answer: 42 });
  });

  it("a worker that lost its lease cannot complete the job", async () => {
    const u = await createTestUser("lease");
    const j = await enqueue(u.id, `lease-${u.id}`);
    await claimNextJob(getDb(), "stale-worker", { jobId: j.id });
    await getDb().agentJob.update({
      where: { id: j.id },
      data: { lockedUntil: new Date(Date.now() - 1000) },
    });
    await claimNextJob(getDb(), "new-worker", { jobId: j.id });
    expect(await runClaimedJob(getDb(), j.id, "stale-worker")).toBe("LOST_LEASE");
    expect((await job(j.id)).lockedBy).toBe("new-worker");
  });

  it("abandons jobs that crash repeatedly", async () => {
    const u = await createTestUser("crashloop");
    const j = await enqueue(u.id, `loop-${u.id}`);
    await getDb().agentJob.update({
      where: { id: j.id },
      data: { attempts: 3, status: "RUNNING", lockedBy: "dead", lockedUntil: new Date(Date.now() - 1000) },
    });
    await drainJobs({ budgetMs: 10_000, jobId: j.id });
    expect(await job(j.id)).toMatchObject({ status: "FAILED", errorCode: "WORKER_CRASHED" });
  });

  it("never executes a job twice under concurrent drains (SKIP LOCKED)", async () => {
    const u = await createTestUser("concurrent");
    const ids = await Promise.all(Array.from({ length: 6 }, (_, i) => enqueue(u.id, `conc-${u.id}-${i}`)));
    await Promise.all(
      Array.from({ length: 4 }, (_, w) =>
        drainJobs({ budgetMs: 20_000, workerId: `w${w}`, types: ["test.pipeline"] }),
      ),
    );
    for (const j of ids) {
      expect((await job(j.id)).status).toBe("SUCCEEDED");
      expect(runs.get(j.id)).toEqual({ one: 1, two: 1, three: 1 });
    }
  });

  it("cancels queued jobs immediately and running jobs between steps", async () => {
    const u = await createTestUser("cancel");
    const queued = await enqueue(u.id, `cq-${u.id}`);
    expect((await requestCancel(getDb(), u.id, queued.id)).status).toBe("CANCELLED");

    const running = await enqueue(u.id, `cr-${u.id}`);
    await claimNextJob(getDb(), "w", { jobId: running.id });
    await requestCancel(getDb(), u.id, running.id);
    expect(await runClaimedJob(getDb(), running.id, "w")).toBe("CANCELLED");
    expect(runs.get(running.id)).toBeUndefined();
  });

  it("releases a job back to the queue when the serverless budget runs out, without consuming an attempt", async () => {
    const u = await createTestUser("budget");
    const label = `slow-${u.id}`;
    behaviour.set(label, "slow");
    const j = await enqueue(u.id, label);
    await claimNextJob(getDb(), "w", { jobId: j.id });
    const outcome = await runClaimedJob(getDb(), j.id, "w", { deadline: Date.now() + 150 });
    expect(outcome).toBe("RELEASED");
    const released = await job(j.id);
    expect(released).toMatchObject({ status: "QUEUED", attempts: 0, lockedBy: null });
    await drainJobs({ budgetMs: 10_000, jobId: j.id });
    expect((await job(j.id)).status).toBe("SUCCEEDED");
    expect(runs.get(j.id)!.two).toBe(1); // completed step not repeated after release
  });

  it("fails unknown job types and invalid inputs without retrying", async () => {
    const u = await createTestUser("unknown");
    const a = (await enqueueJob(getDb(), { userId: u.id, type: "nope", input: {}, idempotencyKey: "a" })).job;
    const b = (
      await enqueueJob(getDb(), {
        userId: u.id,
        type: "test.pipeline",
        input: { label: 7 },
        idempotencyKey: "b",
      })
    ).job;
    await drainJobs({ budgetMs: 10_000, jobId: a.id });
    await drainJobs({ budgetMs: 10_000, jobId: b.id });
    expect(await job(a.id)).toMatchObject({ status: "FAILED", errorCode: "UNKNOWN_JOB_TYPE" });
    expect(await job(b.id)).toMatchObject({ status: "FAILED", errorCode: "INVALID_INPUT" });
  });
});

describe("jobs API", () => {
  it("lists, reads, cancels and retries jobs with ownership checks", async () => {
    const u = await createTestUser("jobsapi");
    const intruder = await createTestUser("jobsintruder");
    const label = `api-${u.id}`;
    behaviour.set(label, "terminal");
    const j = await enqueue(u.id, label);
    await drainJobs({ budgetMs: 10_000, jobId: j.id });

    const list = await call<{ data: JobDto[] }>(listJobsRoute, { cookie: u.cookie });
    expect(list.body.data.map((x) => x.id)).toContain(j.id);
    const one = await call<{ data: JobDto }>(getJobRoute, { cookie: u.cookie, params: { id: j.id } });
    expect(one.body.data).toMatchObject({ status: "FAILED", progress: { completedSteps: 1, totalSteps: 3 } });
    expect(one.body.data.steps?.map((s) => s.name)).toEqual(["one", "two"]);
    expect((await call(getJobRoute, { cookie: intruder.cookie, params: { id: j.id } })).status).toBe(404);
    expect(
      (await call(retryRoute, { method: "POST", cookie: intruder.cookie, params: { id: j.id } })).status,
    ).toBe(404);

    behaviour.set(label, "ok");
    const retried = await call<{ data: JobDto }>(retryRoute, {
      method: "POST",
      cookie: u.cookie,
      params: { id: j.id },
    });
    expect(retried.body.data.status).toBe("QUEUED");
    await drainJobs({ budgetMs: 10_000, jobId: j.id });
    expect((await job(j.id)).status).toBe("SUCCEEDED");
    const retryDone = await call<{ error: { code: string } }>(retryRoute, {
      method: "POST",
      cookie: u.cookie,
      params: { id: j.id },
    });
    expect(retryDone.body.error.code).toBe("INVALID_STATE");

    const k = await enqueue(u.id, `api2-${u.id}`);
    const cancelled = await call<{ data: JobDto }>(cancelRoute, {
      method: "POST",
      cookie: u.cookie,
      params: { id: k.id },
    });
    expect(cancelled.body.data.status).toBe("CANCELLED");
  });

  it("protects the drain endpoint with CRON_SECRET", async () => {
    const req = (auth?: string) =>
      new Request("http://localhost:3000/api/jobs/drain", {
        method: "POST",
        headers: auth ? { authorization: auth } : {},
      });
    const ctx = { params: Promise.resolve({}) };
    delete process.env.CRON_SECRET;
    resetEnvCache();
    expect((await drainPost(req("Bearer anything"), ctx)).status).toBe(404); // disabled without a secret
    process.env.CRON_SECRET = "a-very-long-cron-secret-value";
    resetEnvCache();
    try {
      expect((await drainPost(req(), ctx)).status).toBe(401);
      expect((await drainPost(req("Bearer wrong-secret-of-same-length"), ctx)).status).toBe(401);
      const ok = await drainGet(
        new Request("http://localhost:3000/api/jobs/drain", {
          headers: { authorization: "Bearer a-very-long-cron-secret-value" },
        }),
        ctx,
      );
      expect(ok.status).toBe(200);
      expect(((await ok.json()) as { data: { processed: number } }).data).toHaveProperty("processed");
    } finally {
      delete process.env.CRON_SECRET;
      resetEnvCache();
    }
  });
});
