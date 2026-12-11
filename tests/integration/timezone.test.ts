import { describe, expect, it } from "vitest";
import pg from "pg";
import { createPrismaClient, getDb } from "@/server/db/client";
import { claimNextJob, enqueueJob } from "@/server/jobs/queue";
import { createTestUser } from "../helpers/factories";

/**
 * Regression: the pg driver adapter sends timestamps without an offset. On a server whose
 * timezone is not UTC, values were shifted and DB-side `now()` comparisons (job backoff,
 * leases) broke. The pool pins sessions to UTC; this test proves it on a non-UTC database.
 */
describe("timezone safety", () => {
  it("keeps DB-side now() and application timestamps consistent on a non-UTC server", async () => {
    const url = process.env.DATABASE_URL!;
    const dbName = new URL(url).pathname.slice(1);
    const admin = new pg.Client({ connectionString: url });
    await admin.connect();
    await admin.query(`ALTER DATABASE "${dbName}" SET timezone TO 'Asia/Kolkata'`);
    const client = createPrismaClient(url, 2);
    try {
      const raw = new pg.Client({ connectionString: url });
      await raw.connect();
      expect((await raw.query("SHOW timezone")).rows[0].TimeZone).toBe("Asia/Kolkata"); // the trap is armed
      await raw.end();

      const u = await createTestUser("tz");
      const future = new Date(Date.now() + 60 * 60_000);
      const { job } = await enqueueJob(client, {
        userId: u.id,
        type: "tz.probe",
        input: {},
        idempotencyKey: "tz",
        runAfter: future,
      });
      const [{ secs }] = await client.$queryRaw<Array<{ secs: number }>>`
        SELECT EXTRACT(EPOCH FROM ("runAfter" - now()))::float8 AS secs FROM "AgentJob" WHERE id = ${job.id}`;
      expect(secs).toBeGreaterThan(3500);
      expect(secs).toBeLessThan(3700);
      expect(await claimNextJob(client, "tz-worker", { jobId: job.id })).toBeNull(); // not due for an hour
      const reread = await client.agentJob.findUniqueOrThrow({ where: { id: job.id } });
      expect(Math.abs(reread.runAfter.getTime() - future.getTime())).toBeLessThan(5);
    } finally {
      await client.$disconnect();
      await admin.query(`ALTER DATABASE "${dbName}" RESET timezone`);
      await admin.end();
      await getDb().agentJob.deleteMany({ where: { type: "tz.probe" } });
    }
  });
});
