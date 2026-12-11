import { describe, expect, it } from "vitest";
import { PATCH as finishRoute } from "@/app/api/study-sessions/[id]/route";
import { GET as listRoute, POST as startRoute } from "@/app/api/study-sessions/route";
import type { StudySessionDto } from "@/contracts/study";
import { getDb } from "@/server/db/client";
import { finishSession, startSession } from "@/server/modules/study/service";
import { call } from "../helpers/api";
import { createTestExam, createTestSyllabus, createTestUser } from "../helpers/factories";

type Data<T> = { data: T };
type Err = { error: { code: string; details?: { activeSessionId?: string } } };

describe("study sessions (FR-005)", () => {
  it("starts and completes a session, computing duration", async () => {
    const u = await createTestUser("sess");
    const exam = await createTestExam(u.id);
    const { topics } = await createTestSyllabus(u.id, exam, { S: ["A"] });
    const started = await call<Data<StudySessionDto>>(startRoute, {
      method: "POST",
      cookie: u.cookie,
      body: { topicId: topics.A!.id },
    });
    expect(started.status).toBe(201);
    expect(started.body.data).toMatchObject({ status: "ACTIVE", examId: exam.id, topicId: topics.A!.id });

    // Simulate 25 minutes of study.
    await getDb().studySession.update({
      where: { id: started.body.data.id },
      data: { startedAt: new Date(Date.now() - 25 * 60_000) },
    });
    const done = await call<Data<StudySessionDto>>(finishRoute, {
      method: "PATCH",
      cookie: u.cookie,
      params: { id: started.body.data.id },
      body: { action: "complete", focusRating: 4, notes: "Covered vectors" },
    });
    expect(done.status).toBe(200);
    expect(done.body.data).toMatchObject({ status: "COMPLETED", durationMinutes: 25, focusRating: 4 });

    const list = await call<Data<StudySessionDto[]>>(listRoute, { cookie: u.cookie });
    expect(list.body.data).toHaveLength(1);
  });

  it("allows only one active session at a time", async () => {
    const u = await createTestUser("one");
    const first = await call<Data<StudySessionDto>>(startRoute, {
      method: "POST",
      cookie: u.cookie,
      body: {},
    });
    const second = await call<Err>(startRoute, { method: "POST", cookie: u.cookie, body: {} });
    expect(second.status).toBe(409);
    expect(second.body.error.details?.activeSessionId).toBe(first.body.data.id);
  });

  it("is idempotent on duplicate completion and safe under concurrent completion", async () => {
    const u = await createTestUser("idem");
    const s = await startSession(getDb(), u.id, {});
    const [a, b] = await Promise.all([
      finishSession(getDb(), u.id, s.id, { action: "complete" }),
      finishSession(getDb(), u.id, s.id, { action: "complete" }),
    ]);
    expect(a.status).toBe("COMPLETED");
    expect(b.status).toBe("COMPLETED");
    expect(a.endedAt).toBe(b.endedAt);
    const again = await finishSession(getDb(), u.id, s.id, { action: "complete" });
    expect(again.endedAt).toBe(a.endedAt);
  });

  it("rejects completing an abandoned session", async () => {
    const u = await createTestUser("aband");
    const s = await startSession(getDb(), u.id, {});
    await finishSession(getDb(), u.id, s.id, { action: "abandon" });
    await expect(finishSession(getDb(), u.id, s.id, { action: "complete" })).rejects.toMatchObject({
      code: "INVALID_STATE",
    });
  });

  it("rejects topics or exams owned by other users", async () => {
    const a = await createTestUser("owner");
    const b = await createTestUser("intruder");
    const exam = await createTestExam(a.id);
    const { topics } = await createTestSyllabus(a.id, exam, { S: ["A"] });
    const res = await call(startRoute, { method: "POST", cookie: b.cookie, body: { topicId: topics.A!.id } });
    expect(res.status).toBe(404);
    const res2 = await call(startRoute, { method: "POST", cookie: b.cookie, body: { examId: exam.id } });
    expect(res2.status).toBe(404);
  });
});
