import { describe, expect, it } from "vitest";
import { PUT as setPrereqRoute } from "@/app/api/topics/[id]/prerequisites/route";
import { POST as createTopicRoute } from "@/app/api/subjects/[id]/topics/route";
import type { TopicDto } from "@/contracts/syllabus";
import { getDb } from "@/server/db/client";
import {
  createSubject,
  createTopic,
  deleteTopic,
  getSyllabus,
  setPrerequisites,
  updateTopic,
} from "@/server/modules/syllabus/service";
import { call } from "../helpers/api";
import { createTestExam, createTestSyllabus, createTestUser } from "../helpers/factories";

type Err = { error: { code: string; message: string; details?: { cycle?: Array<{ title: string }> } } };

describe("subjects, topics and prerequisites (FR-009)", () => {
  it("builds a hierarchical syllabus and returns it in order", async () => {
    const u = await createTestUser("syl");
    const exam = await createTestExam(u.id);
    const subject = await createSubject(getDb(), u.id, exam.id, { name: "Mechanics", officialWeight: 40 });
    const unit = await createTopic(getDb(), u.id, subject.id, { title: "Unit 1" });
    const child = await createTopic(getDb(), u.id, subject.id, { title: "Introduction", parentId: unit.id });
    const unit2 = await createTopic(getDb(), u.id, subject.id, { title: "Unit 2" });
    // Same title under a different parent is allowed.
    await createTopic(getDb(), u.id, subject.id, { title: "Introduction", parentId: unit2.id });

    const syllabus = await getSyllabus(getDb(), u.id, exam.id);
    expect(syllabus.subjects[0]!.officialWeight).toBe(40);
    expect(syllabus.subjects[0]!.topics.map((t) => t.title).sort()).toEqual([
      "Introduction",
      "Introduction",
      "Unit 1",
      "Unit 2",
    ]);
    expect(child.parentId).toBe(unit.id);
    expect(syllabus.subjects[0]!.topicCount).toBe(4);
  });

  it("rejects duplicate titles case- and whitespace-insensitively among siblings", async () => {
    const u = await createTestUser("dupt");
    const exam = await createTestExam(u.id);
    const subject = await createSubject(getDb(), u.id, exam.id, { name: "S" });
    const first = await call(createTopicRoute, {
      method: "POST",
      cookie: u.cookie,
      params: { id: subject.id },
      body: { title: "Newton's Laws" },
    });
    expect(first.status).toBe(201);
    const dup = await call<Err>(createTopicRoute, {
      method: "POST",
      cookie: u.cookie,
      params: { id: subject.id },
      body: { title: "  newton's   LAWS." },
    });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe("DUPLICATE");
  });

  it("rejects a parent topic from another subject and invalid field values", async () => {
    const u = await createTestUser("parent");
    const exam = await createTestExam(u.id);
    const { subjects, topics } = await createTestSyllabus(u.id, exam);
    await expect(
      createTopic(getDb(), u.id, subjects[1]!.id, { title: "X", parentId: topics.Kinematics!.id }),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    const bad = await call(createTopicRoute, {
      method: "POST",
      cookie: u.cookie,
      params: { id: subjects[0]!.id },
      body: { title: "Y", difficulty: 9, estimatedMinutes: 1 },
    });
    expect(bad.status).toBe(400);
  });

  it("sets prerequisites and rejects cycles with the cycle path", async () => {
    const u = await createTestUser("cycle");
    const exam = await createTestExam(u.id);
    const { topics } = await createTestSyllabus(u.id, exam, { S: ["A", "B", "C"] });
    const [A, B, C] = [topics.A!, topics.B!, topics.C!];
    await setPrerequisites(getDb(), u.id, B.id, [A.id]); // B requires A
    await setPrerequisites(getDb(), u.id, C.id, [B.id]); // C requires B
    const res = await call<Err>(setPrereqRoute, {
      method: "PUT",
      cookie: u.cookie,
      params: { id: A.id },
      body: { prerequisiteIds: [C.id] }, // A requires C → cycle
    });
    expect(res.status).toBe(422);
    const path = res.body.error.details!.cycle!.map((n) => n.title);
    expect(path[0]).toBe(path[path.length - 1]);
    expect(new Set(path)).toEqual(new Set(["A", "B", "C"]));
    // Graph unchanged after the rejected update.
    expect(await getDb().topicPrerequisite.count({ where: { topicId: A.id } })).toBe(0);
  });

  it("rejects self-prerequisites, duplicates and topics from other exams", async () => {
    const u = await createTestUser("selfp");
    const exam = await createTestExam(u.id);
    const other = await createTestExam(u.id);
    const { topics } = await createTestSyllabus(u.id, exam, { S: ["A", "B"] });
    const { topics: otherTopics } = await createTestSyllabus(u.id, other, { S: ["Z"] });
    await expect(setPrerequisites(getDb(), u.id, topics.A!.id, [topics.A!.id])).rejects.toMatchObject({
      code: "VALIDATION_ERROR",
    });
    await expect(setPrerequisites(getDb(), u.id, topics.A!.id, [otherTopics.Z!.id])).rejects.toMatchObject({
      code: "VALIDATION_ERROR",
    });
    const dup = await call(setPrereqRoute, {
      method: "PUT",
      cookie: u.cookie,
      params: { id: topics.A!.id },
      body: { prerequisiteIds: [topics.B!.id, topics.B!.id] },
    });
    expect(dup.status).toBe(400);
  });

  it("prevents concurrent edits from jointly creating a cycle (row lock)", async () => {
    const u = await createTestUser("concycle");
    const exam = await createTestExam(u.id);
    const { topics } = await createTestSyllabus(u.id, exam, { S: ["A", "B"] });
    const results = await Promise.allSettled([
      setPrerequisites(getDb(), u.id, topics.A!.id, [topics.B!.id]),
      setPrerequisites(getDb(), u.id, topics.B!.id, [topics.A!.id]),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((r) => r.status === "rejected")).toHaveLength(1);
    expect(await getDb().topicPrerequisite.count({ where: { userId: u.id } })).toBe(1);
  });

  it("rolls back the whole transaction when part of an update fails", async () => {
    const u = await createTestUser("rollback");
    const exam = await createTestExam(u.id);
    const { topics } = await createTestSyllabus(u.id, exam, { S: ["A", "B"] });
    // Mastery change + duplicate title in one update: the unique violation must also undo the mastery change.
    await expect(
      updateTopic(getDb(), u.id, topics.A!.id, { title: "B", mastery: 0.9 }),
    ).rejects.toMatchObject({
      code: "DUPLICATE",
    });
    const a = await getDb().syllabusTopic.findUniqueOrThrow({ where: { id: topics.A!.id } });
    expect(a.mastery).toBe(0);
    expect(await getDb().progressRecord.count({ where: { topicId: topics.A!.id } })).toBe(0);
  });

  it("records manual mastery changes in progress history", async () => {
    const u = await createTestUser("mastery");
    const exam = await createTestExam(u.id);
    const { topics } = await createTestSyllabus(u.id, exam, { S: ["A"] });
    const updated: TopicDto = await updateTopic(getDb(), u.id, topics.A!.id, { mastery: 0.5 });
    expect(updated.mastery).toBe(0.5);
    const records = await getDb().progressRecord.findMany({ where: { topicId: topics.A!.id } });
    expect(records).toMatchObject([{ source: "MANUAL", masteryBefore: 0, masteryAfter: 0.5 }]);
  });

  it("deleting a topic removes its children and prerequisite edges", async () => {
    const u = await createTestUser("deltopic");
    const exam = await createTestExam(u.id);
    const subject = await createSubject(getDb(), u.id, exam.id, { name: "S" });
    const parent = await createTopic(getDb(), u.id, subject.id, { title: "P" });
    await createTopic(getDb(), u.id, subject.id, { title: "C", parentId: parent.id });
    const other = await createTopic(getDb(), u.id, subject.id, { title: "O" });
    await setPrerequisites(getDb(), u.id, other.id, [parent.id]);
    await deleteTopic(getDb(), u.id, parent.id);
    expect(await getDb().syllabusTopic.count({ where: { subjectId: subject.id } })).toBe(1);
    expect(await getDb().topicPrerequisite.count({ where: { topicId: other.id } })).toBe(0);
  });

  it("enforces database CHECK constraints even if application validation is bypassed", async () => {
    const u = await createTestUser("check");
    const exam = await createTestExam(u.id);
    const { topics } = await createTestSyllabus(u.id, exam, { S: ["A"] });
    await expect(
      getDb().syllabusTopic.update({ where: { id: topics.A!.id }, data: { mastery: 1.5 } }),
    ).rejects.toThrow();
    await expect(
      getDb().topicPrerequisite.create({
        data: { topicId: topics.A!.id, prerequisiteId: topics.A!.id, userId: u.id },
      }),
    ).rejects.toThrow();
  });
});
