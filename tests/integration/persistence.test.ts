import { describe, expect, it } from "vitest";
import { createPrismaClient, disconnectDb, getDb } from "@/server/db/client";
import { createTestExam, createTestSyllabus, createTestUser } from "../helpers/factories";

describe("state persistence across application restarts", () => {
  it("data written by one process lifetime is visible to a fresh client", async () => {
    const u = await createTestUser("persist");
    const exam = await createTestExam(u.id, { name: "Durable" });
    await createTestSyllabus(u.id, exam, { S: ["A", "B"] });

    // Simulate a restart: tear down the pooled client, then read through a brand-new one.
    await disconnectDb();
    const fresh = createPrismaClient(process.env.DATABASE_URL!);
    try {
      const reloaded = await fresh.exam.findUniqueOrThrow({
        where: { id: exam.id },
        include: { topics: true, subjects: true },
      });
      expect(reloaded.name).toBe("Durable");
      expect(reloaded.topics).toHaveLength(2);
      const session = await fresh.session.findFirst({ where: { userId: u.id } });
      expect(session).not.toBeNull(); // users stay signed in across restarts
    } finally {
      await fresh.$disconnect();
    }
    // The singleton reconnects transparently.
    expect(await getDb().exam.count({ where: { userId: u.id } })).toBe(1);
  });
});
