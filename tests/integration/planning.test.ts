import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { POST as consentRoute } from "@/app/api/ai/consent/route";
import { PATCH as patchExamRoute } from "@/app/api/exams/[id]/route";
import { POST as adaptRoute } from "@/app/api/exams/[id]/plan/adapt/route";
import { GET as planRoute } from "@/app/api/exams/[id]/plan/route";
import { POST as generateRoute } from "@/app/api/exams/[id]/plan/versions/route";
import { POST as activateRoute } from "@/app/api/plan-versions/[id]/activate/route";
import { POST as explainRoute } from "@/app/api/plan-versions/[id]/explain/route";
import { GET as versionRoute } from "@/app/api/plan-versions/[id]/route";
import { PATCH as profileRoute } from "@/app/api/profile/route";
import { POST as startSessionRoute } from "@/app/api/study-sessions/route";
import { PATCH as finishSessionRoute } from "@/app/api/study-sessions/[id]/route";
import { GET as tasksRoute } from "@/app/api/tasks/route";
import { PATCH as taskRoute } from "@/app/api/tasks/[id]/route";
import { PUT as prereqRoute } from "@/app/api/topics/[id]/prerequisites/route";
import { AI_CONSENT_VERSION } from "@/contracts/ai";
import type { ExamDto } from "@/contracts/exams";
import type {
  AgendaDto,
  GeneratePlanResultDto,
  PlanDto,
  PlanVersionDetailDto,
  StudyTaskDto,
} from "@/contracts/planning";
import { setAiProviderForTesting } from "@/server/ai/provider";
import { MockProvider } from "@/server/ai/mock";
import { getDb } from "@/server/db/client";
import { addDays } from "@/server/domain/dates";
import { call, futureDate } from "../helpers/api";
import { createTestExam, createTestSyllabus, createTestUser, type TestUser } from "../helpers/factories";

type Ok<T> = { data: T };
type Err = { error: { code: string } };

beforeEach(async () => {
  await getDb().aIRequest.deleteMany({});
});
afterEach(() => setAiProviderForTesting(undefined));

async function setup(prefix: string) {
  const u = await createTestUser(prefix);
  const exam = await createTestExam(u.id, { targetDate: futureDate(28) });
  const { topics } = await createTestSyllabus(u.id, exam, {
    Mechanics: ["Kinematics", "Dynamics"],
    Thermodynamics: ["Heat", "Entropy"],
  });
  return { u, exam, topics };
}

const generate = (u: TestUser, examId: string, body: object = {}) =>
  call<Ok<GeneratePlanResultDto> & Err>(generateRoute, {
    method: "POST",
    cookie: u.cookie,
    params: { id: examId },
    body,
  });
const plan = async (u: TestUser, examId: string) =>
  (await call<Ok<PlanDto>>(planRoute, { cookie: u.cookie, params: { id: examId } })).body.data;

describe("roadmap generation (FR-004, FR-012)", () => {
  it("generates a deterministic plan that respects prerequisites, activates it, and de-duplicates", async () => {
    const { u, exam, topics } = await setup("plan-gen");
    // Dynamics requires Kinematics; Entropy requires Heat.
    for (const [t, p] of [
      ["Dynamics", "Kinematics"],
      ["Entropy", "Heat"],
    ] as const) {
      const r = await call(prereqRoute, {
        method: "PUT",
        cookie: u.cookie,
        params: { id: topics[t]!.id },
        body: { prerequisiteIds: [topics[p]!.id] },
      });
      expect(r.status).toBe(200);
    }

    const first = await generate(u, exam.id);
    expect(first.status).toBe(201);
    const v = first.body.data.version;
    expect(first.body.data.created).toBe(true);
    expect(v).toMatchObject({ versionNumber: 1, reason: "INITIAL", isActive: true, feasibility: "FEASIBLE" });
    expect(v.tasks.length).toBeGreaterThan(0);
    expect(v.targetDate).toBe(exam.targetDate);
    const lastOf = (id: string) =>
      Math.max(...v.tasks.filter((t) => t.topicId === id && t.kind !== "REVISE").map((t) => t.position));
    const firstOf = (id: string) =>
      Math.min(...v.tasks.filter((t) => t.topicId === id).map((t) => t.position));
    expect(lastOf(topics.Kinematics!.id)).toBeLessThan(firstOf(topics.Dynamics!.id));
    expect(lastOf(topics.Heat!.id)).toBeLessThan(firstOf(topics.Entropy!.id));
    for (const t of v.tasks) expect(t.scheduledDate < exam.targetDate).toBe(true);

    const again = await generate(u, exam.id);
    expect(again.status).toBe(200);
    expect(again.body.data).toMatchObject({ created: false, version: { id: v.id } });
    expect((await plan(u, exam.id)).versions).toHaveLength(1);
  });

  it("creates a new immutable version when inputs change, and activates only on request", async () => {
    const { u, exam } = await setup("plan-versions");
    const v1 = (await generate(u, exam.id)).body.data.version;
    const prof = await call(profileRoute, {
      method: "PATCH",
      cookie: u.cookie,
      body: { weekdayMinutes: [120, 120, 120, 120, 120, 120, 120] },
    });
    expect(prof.status).toBe(200);

    const v2 = (await generate(u, exam.id)).body.data.version;
    expect(v2).toMatchObject({ versionNumber: 2, reason: "REGENERATED", isActive: false });
    let p = await plan(u, exam.id);
    expect(p.activeVersion!.id).toBe(v1.id);
    expect(p.versions.map((x) => x.versionNumber)).toEqual([2, 1]);

    const act = await call<Ok<PlanVersionDetailDto>>(activateRoute, {
      method: "POST",
      cookie: u.cookie,
      params: { id: v2.id },
    });
    expect(act.body.data.isActive).toBe(true);
    p = await plan(u, exam.id);
    expect(p.activeVersion!.id).toBe(v2.id);
    // v1 is untouched (immutable history).
    const old = await call<Ok<PlanVersionDetailDto>>(versionRoute, {
      cookie: u.cookie,
      params: { id: v1.id },
    });
    expect(old.body.data.tasks).toHaveLength(v1.tasks.length);
  });

  it("reports an infeasible plan when the syllabus is empty", async () => {
    const u = await createTestUser("plan-empty");
    const exam = await createTestExam(u.id);
    const r = await generate(u, exam.id);
    expect(r.status).toBe(201);
    expect(r.body.data.version).toMatchObject({ feasibility: "INFEASIBLE", tasks: [] });
    expect(r.body.data.version.warnings[0]!.code).toBe("NO_TOPICS");
  });
});

describe("tasks, agenda and adaptation (FR-005, FR-007)", () => {
  it("completes tasks idempotently and lists today's agenda", async () => {
    const { u, exam } = await setup("plan-tasks");
    const v = (await generate(u, exam.id)).body.data.version;
    const first = v.tasks[0]!;
    const done = await call<Ok<StudyTaskDto>>(taskRoute, {
      method: "PATCH",
      cookie: u.cookie,
      params: { id: first.id },
      body: { status: "DONE", actualMinutes: 40 },
    });
    expect(done.body.data).toMatchObject({ status: "DONE", actualMinutes: 40 });
    const completedAt = done.body.data.completedAt;
    const again = await call<Ok<StudyTaskDto>>(taskRoute, {
      method: "PATCH",
      cookie: u.cookie,
      params: { id: first.id },
      body: { status: "DONE", actualMinutes: 40 },
    });
    expect(again.body.data.completedAt).toBe(completedAt);

    const agenda = await call<Ok<AgendaDto>>(tasksRoute, {
      cookie: u.cookie,
      query: { from: v.startDate, to: addDays(v.startDate, 6) },
    });
    expect(agenda.status).toBe(200);
    expect(agenda.body.data.tasks.length).toBeGreaterThan(0);
    expect(agenda.body.data.tasks[0]).toMatchObject({ examId: exam.id, examName: exam.name });
    const bad = await call(tasksRoute, { cookie: u.cookie, query: { from: "2030-01-10", to: "2030-01-01" } });
    expect(bad.status).toBe(400);
  });

  it("marks the linked task done when a study session completes", async () => {
    const { u, exam } = await setup("plan-session");
    const v = (await generate(u, exam.id)).body.data.version;
    const task = v.tasks[0]!;
    const s = await call<Ok<{ id: string }>>(startSessionRoute, {
      method: "POST",
      cookie: u.cookie,
      body: { taskId: task.id },
    });
    expect(s.status).toBe(201);
    await call(finishSessionRoute, {
      method: "PATCH",
      cookie: u.cookie,
      params: { id: s.body.data.id },
      body: { action: "complete", durationMinutes: 30 },
    });
    const after = await call<Ok<PlanVersionDetailDto>>(versionRoute, {
      cookie: u.cookie,
      params: { id: v.id },
    });
    expect(after.body.data.tasks.find((t) => t.id === task.id)).toMatchObject({
      status: "DONE",
      actualMinutes: 30,
    });
    expect(after.body.data.doneCount).toBe(1);
  });

  it("adapts: completed learning and remediation are reflected in a new active version", async () => {
    const { u, exam, topics } = await setup("plan-adapt");
    const v1 = (await generate(u, exam.id)).body.data.version;
    const kinLearn = v1.tasks.filter((t) => t.topicId === topics.Kinematics!.id && t.kind === "LEARN");
    for (const t of kinLearn) {
      await call(taskRoute, {
        method: "PATCH",
        cookie: u.cookie,
        params: { id: t.id },
        body: { status: "DONE" },
      });
    }
    // Simulate a poor assessment result on Heat.
    await getDb().syllabusTopic.update({ where: { id: topics.Heat!.id }, data: { mastery: 0.2 } });
    await getDb().progressRecord.create({
      data: {
        userId: u.id,
        examId: exam.id,
        topicId: topics.Heat!.id,
        source: "ASSESSMENT",
        masteryBefore: 0.5,
        masteryAfter: 0.2,
        scoreRatio: 0.1,
      },
    });

    const r = await call<Ok<GeneratePlanResultDto>>(adaptRoute, {
      method: "POST",
      cookie: u.cookie,
      params: { id: exam.id },
    });
    expect(r.status).toBe(201);
    const v2 = r.body.data.version;
    expect(v2).toMatchObject({ versionNumber: 2, reason: "ADAPTED", isActive: true });
    expect(v2.tasks.filter((t) => t.topicId === topics.Kinematics!.id && t.kind === "LEARN")).toHaveLength(0);
    expect(
      v2.tasks.some((t) => t.topicId === topics.Heat!.id && t.title.startsWith("Remedial practice")),
    ).toBe(true);
  });

  it("re-plans when the exam date changes", async () => {
    const { u, exam } = await setup("plan-date");
    await generate(u, exam.id);
    const newDate = futureDate(40);
    const r = await call<Ok<{ exam: ExamDto; targetDateChanged: boolean }>>(patchExamRoute, {
      method: "PATCH",
      cookie: u.cookie,
      params: { id: exam.id },
      body: { targetDate: newDate, expectedVersion: exam.version },
    });
    expect(r.status).toBe(200);
    const p = await plan(u, exam.id);
    expect(p.activeVersion).toMatchObject({ versionNumber: 2, reason: "DATE_CHANGED", targetDate: newDate });
  });
});

describe("AI plan explanation (advisory only)", () => {
  it("requires consent, stores the explanation, and reuses it without another AI call", async () => {
    const { u, exam } = await setup("plan-explain");
    const v = (await generate(u, exam.id)).body.data.version;
    const denied = await call<Err>(explainRoute, {
      method: "POST",
      cookie: u.cookie,
      params: { id: v.id },
      body: {},
    });
    expect(denied.status).toBe(403);
    expect(denied.body.error.code).toBe("AI_CONSENT_REQUIRED");

    await call(consentRoute, { method: "POST", cookie: u.cookie, body: { version: AI_CONSENT_VERSION } });
    const spy = new MockProvider("normal");
    setAiProviderForTesting(spy);
    const r = await call<Ok<PlanVersionDetailDto>>(explainRoute, {
      method: "POST",
      cookie: u.cookie,
      params: { id: v.id },
      body: {},
    });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.data.aiExplanation).toMatch(/This plan covers 4 topics/);
    // Dates and tasks are unchanged by the explanation.
    expect(r.body.data.tasks.map((t) => [t.id, t.scheduledDate, t.plannedMinutes])).toEqual(
      v.tasks.map((t) => [t.id, t.scheduledDate, t.plannedMinutes]),
    );
    await call(explainRoute, { method: "POST", cookie: u.cookie, params: { id: v.id }, body: {} });
    expect(spy.calls).toBe(1);
  });
});

describe("ownership", () => {
  it("hides other users' plans, versions and tasks (404)", async () => {
    const { u, exam } = await setup("plan-owner");
    const v = (await generate(u, exam.id)).body.data.version;
    const other = await createTestUser("plan-intruder");
    expect((await call(planRoute, { cookie: other.cookie, params: { id: exam.id } })).status).toBe(404);
    expect((await generate(other, exam.id)).status).toBe(404);
    expect((await call(versionRoute, { cookie: other.cookie, params: { id: v.id } })).status).toBe(404);
    expect(
      (await call(activateRoute, { method: "POST", cookie: other.cookie, params: { id: v.id } })).status,
    ).toBe(404);
    expect(
      (
        await call(taskRoute, {
          method: "PATCH",
          cookie: other.cookie,
          params: { id: v.tasks[0]!.id },
          body: { status: "DONE" },
        })
      ).status,
    ).toBe(404);
    const agenda = await call<Ok<AgendaDto>>(tasksRoute, {
      cookie: other.cookie,
      query: { from: v.startDate, to: v.targetDate },
    });
    expect(agenda.body.data.tasks).toEqual([]);
  });
});
