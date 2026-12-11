import { describe, expect, it } from "vitest";
import { DELETE as deleteExam, GET as getExam, PATCH as patchExam } from "@/app/api/exams/[id]/route";
import { GET as listExams } from "@/app/api/exams/route";
import { GET as getSyllabus } from "@/app/api/exams/[id]/syllabus/route";
import { POST as createSubject } from "@/app/api/exams/[id]/subjects/route";
import { DELETE as deleteSubject, PATCH as patchSubject } from "@/app/api/subjects/[id]/route";
import { POST as createTopic } from "@/app/api/subjects/[id]/topics/route";
import { DELETE as deleteTopic, PATCH as patchTopic } from "@/app/api/topics/[id]/route";
import { PUT as setPrereqs } from "@/app/api/topics/[id]/prerequisites/route";
import { PATCH as finishSessionRoute } from "@/app/api/study-sessions/[id]/route";
import { getDb } from "@/server/db/client";
import { startSession } from "@/server/modules/study/service";
import { call } from "../helpers/api";
import { createTestExam, createTestSyllabus, createTestUser } from "../helpers/factories";

/**
 * T1 / FR-022: every resource endpoint returns 404 (never 403, never data) for another user's ids,
 * and never mutates the owner's data.
 */
describe("cross-user access isolation", () => {
  it("returns 404 for every foreign resource and leaves the owner's data untouched", async () => {
    const owner = await createTestUser("owner");
    const intruder = await createTestUser("intruder");
    const exam = await createTestExam(owner.id, { name: "Private" });
    const { subjects, topics } = await createTestSyllabus(owner.id, exam, { S: ["A", "B"] });
    const session = await startSession(getDb(), owner.id, {});
    const c = intruder.cookie;

    const attempts = await Promise.all([
      call(getExam, { cookie: c, params: { id: exam.id } }),
      call(patchExam, {
        method: "PATCH",
        cookie: c,
        params: { id: exam.id },
        body: { expectedVersion: 1, name: "Hacked" },
      }),
      call(deleteExam, { method: "DELETE", cookie: c, params: { id: exam.id } }),
      call(getSyllabus, { cookie: c, params: { id: exam.id } }),
      call(createSubject, { method: "POST", cookie: c, params: { id: exam.id }, body: { name: "Injected" } }),
      call(patchSubject, {
        method: "PATCH",
        cookie: c,
        params: { id: subjects[0]!.id },
        body: { name: "Hacked" },
      }),
      call(deleteSubject, { method: "DELETE", cookie: c, params: { id: subjects[0]!.id } }),
      call(createTopic, {
        method: "POST",
        cookie: c,
        params: { id: subjects[0]!.id },
        body: { title: "Injected" },
      }),
      call(patchTopic, { method: "PATCH", cookie: c, params: { id: topics.A!.id }, body: { mastery: 1 } }),
      call(deleteTopic, { method: "DELETE", cookie: c, params: { id: topics.A!.id } }),
      call(setPrereqs, {
        method: "PUT",
        cookie: c,
        params: { id: topics.A!.id },
        body: { prerequisiteIds: [] },
      }),
      call(finishSessionRoute, {
        method: "PATCH",
        cookie: c,
        params: { id: session.id },
        body: { action: "abandon" },
      }),
    ]);
    for (const r of attempts) expect(r.status).toBe(404);

    const list = await call<{ data: unknown[] }>(listExams, { cookie: c });
    expect(list.body.data).toEqual([]);

    const examAfter = await getDb().exam.findUniqueOrThrow({ where: { id: exam.id } });
    expect(examAfter.name).toBe("Private");
    expect(await getDb().syllabusTopic.count({ where: { examId: exam.id } })).toBe(2);
    expect(await getDb().subject.count({ where: { examId: exam.id } })).toBe(1);
    expect((await getDb().studySession.findUniqueOrThrow({ where: { id: session.id } })).status).toBe(
      "ACTIVE",
    );
  });

  it("cannot attach another user's topic as a prerequisite", async () => {
    const owner = await createTestUser("o2");
    const intruder = await createTestUser("i2");
    const exam = await createTestExam(owner.id);
    const { topics } = await createTestSyllabus(owner.id, exam, { S: ["A"] });
    const mine = await createTestExam(intruder.id);
    const { topics: myTopics } = await createTestSyllabus(intruder.id, mine, { S: ["Mine"] });
    const res = await call(setPrereqs, {
      method: "PUT",
      cookie: intruder.cookie,
      params: { id: myTopics.Mine!.id },
      body: { prerequisiteIds: [topics.A!.id] },
    });
    expect(res.status).toBe(400);
  });
});
