import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { POST as consentRoute } from "@/app/api/ai/consent/route";
import { GET as listRunsRoute, POST as startRoute } from "@/app/api/agent/runs/route";
import { GET as workflowsRoute } from "@/app/api/agent/workflows/route";
import { POST as submitRoute } from "@/app/api/assessments/[id]/submit/route";
import { POST as createAssessmentRoute } from "@/app/api/assessments/route";
import { POST as planVersionsRoute } from "@/app/api/exams/[id]/plan/versions/route";
import { GET as jobRoute } from "@/app/api/jobs/[id]/route";
import { AI_CONSENT_VERSION } from "@/contracts/ai";
import type { AgentRunDto, AgentWorkflowDto } from "@/contracts/agent";
import type { AssessmentDto } from "@/contracts/assessments";
import type { JobDto } from "@/contracts/jobs";
import { MockProvider } from "@/server/ai/mock";
import { setAiProviderForTesting } from "@/server/ai/provider";
import { getDb } from "@/server/db/client";
import { call } from "../helpers/api";
import { processQueue, runJob, uploadFile } from "../helpers/documents";
import { createTestExam, createTestSyllabus, createTestUser, type TestUser } from "../helpers/factories";

type Ok<T> = { data: T };
type Err = { error: { code: string } };

const NOTES = `# Physics notes

## Entropy
Entropy measures the disorder of a system. In an isolated system it never decreases over time.

## Kinematics
Velocity is the rate of change of displacement. Acceleration is the rate of change of velocity.
`;

beforeEach(async () => {
  await getDb().aIRequest.deleteMany({});
});
afterEach(() => setAiProviderForTesting(undefined));

async function setup(prefix: string, { consent = false } = {}) {
  const u = await createTestUser(prefix);
  const exam = await createTestExam(u.id);
  const { topics } = await createTestSyllabus(u.id, exam, { Physics: ["Entropy", "Kinematics", "Optics"] });
  const up = await uploadFile(u.cookie, "physics.md", new TextEncoder().encode(NOTES), {
    kind: "NOTES",
    examId: exam.id,
  });
  expect(up.status).toBe(201);
  await processQueue();
  if (consent)
    await call(consentRoute, { method: "POST", cookie: u.cookie, body: { version: AI_CONSENT_VERSION } });
  return { u, exam, topics };
}

async function start(u: TestUser, body: object) {
  return call<Ok<AgentRunDto> & Err>(startRoute, { method: "POST", cookie: u.cookie, body });
}
async function runToEnd(u: TestUser, body: object): Promise<JobDto> {
  const r = await start(u, body);
  expect(r.status, JSON.stringify(r.body)).toBe(202);
  await runJob(r.body.data.id);
  const j = await call<Ok<JobDto>>(jobRoute, { cookie: u.cookie, params: { id: r.body.data.id } });
  return j.body.data;
}

describe("agent workflows (FR-018)", () => {
  it("lists the fixed workflows and their typed tools", async () => {
    const u = await createTestUser("agent-list");
    const r = await call<Ok<AgentWorkflowDto[]>>(workflowsRoute, { cookie: u.cookie });
    expect(r.body.data.map((w) => w.name)).toEqual(["weekly_summary", "remediation", "topic_notes"]);
    const tools = r.body.data.flatMap((w) => w.tools.map((t) => t.name));
    expect(tools).not.toContain("sql");
    expect(r.body.data[0]!.tools.every((t) => ["read", "write"].includes(t.permission))).toBe(true);
  });

  it("weekly summary runs deterministically as a checkpointed job and writes a note and memory", async () => {
    const { u, exam } = await setup("agent-weekly");
    await call(planVersionsRoute, { method: "POST", cookie: u.cookie, params: { id: exam.id }, body: {} });
    const job = await runToEnd(u, { workflow: "weekly_summary", examId: exam.id });
    expect(job.status, JSON.stringify(job)).toBe("SUCCEEDED");
    expect(job.steps!.map((s) => s.name)).toEqual(["gather", "compose_and_save", "remember"]);
    expect(job.output).toMatchObject({ aiUsed: false, fallbackReason: null });
    const note = await getDb().note.findUniqueOrThrow({
      where: { id: (job.output as { noteId: string }).noteId },
    });
    expect(note).toMatchObject({ source: "GENERATED", examId: exam.id });
    expect(note.body).toContain("## Next 7 days");
    expect(
      await getDb().memoryItem.count({ where: { userId: u.id, category: "AGENT_HISTORY", source: "AGENT" } }),
    ).toBe(1);
    expect(await getDb().aIRequest.count()).toBe(0);
    const audits = await getDb().auditEvent.findMany({
      where: { userId: u.id, actorType: "AGENT" },
      select: { action: true },
    });
    expect(audits.map((a) => a.action)).toEqual(
      expect.arrayContaining(["agent.tool.get_progress", "agent.tool.save_note", "agent.tool.remember"]),
    );

    // Re-running on the same day updates the same note (new version) instead of duplicating it.
    const again = await runToEnd(u, { workflow: "weekly_summary", examId: exam.id });
    expect((again.output as { noteId: string }).noteId).toBe(note.id);
    expect(await getDb().note.count({ where: { userId: u.id } })).toBe(1);
  });

  it("does not start a duplicate of a queued run, and requires consent to use AI", async () => {
    const { u, exam } = await setup("agent-dup");
    const a = await start(u, { workflow: "weekly_summary", examId: exam.id });
    const b = await start(u, { workflow: "weekly_summary", examId: exam.id });
    expect(a.status).toBe(202);
    expect(b.status).toBe(200);
    expect(b.body.data.id).toBe(a.body.data.id);
    const denied = await start(u, { workflow: "weekly_summary", examId: exam.id, useAi: true });
    expect(denied.status).toBe(403);
    expect(denied.body.error.code).toBe("AI_CONSENT_REQUIRED");
    await runJob(a.body.data.id);
  });

  it("uses AI when opted in, and falls back to deterministic output when the quota is exhausted", async () => {
    const { u, exam, topics } = await setup("agent-ai", { consent: true });
    const ok = await runToEnd(u, {
      workflow: "topic_notes",
      examId: exam.id,
      topicId: topics.Entropy!.id,
      useAi: true,
    });
    expect(ok.status).toBe("SUCCEEDED");
    expect(ok.output).toMatchObject({ aiUsed: true });
    const note = await getDb().note.findFirstOrThrow({
      where: { userId: u.id, topicId: topics.Entropy!.id },
    });
    expect(note.body).toMatch(/\[S1\]\(paw:\/\/documents\/[0-9a-f-]+#chunk-[0-9a-f-]+/);
    expect(note.body).toContain("Drafted by AI");

    setAiProviderForTesting(new MockProvider("quota_exhausted"));
    const fb = await runToEnd(u, { workflow: "weekly_summary", examId: exam.id, useAi: true });
    expect(fb.status).toBe("SUCCEEDED");
    expect(fb.output).toMatchObject({ aiUsed: false, fallbackReason: "AI_QUOTA_EXHAUSTED" });
  });

  it("topic notes without AI are extractive and cite their sources; missing material is reported", async () => {
    const { u, exam, topics } = await setup("agent-notes");
    const job = await runToEnd(u, {
      workflow: "topic_notes",
      examId: exam.id,
      topicId: topics.Kinematics!.id,
    });
    expect(job.status).toBe("SUCCEEDED");
    const note = await getDb().note.findFirstOrThrow({
      where: { userId: u.id, topicId: topics.Kinematics!.id },
    });
    expect(note.body).toContain("not AI-generated");
    expect(note.body).toContain("Velocity is the rate of change of displacement.");
    expect(note.frontmatter).toMatchObject({ type: "topic-notes", sources: ["physics"] });

    const none = await runToEnd(u, { workflow: "topic_notes", examId: exam.id, topicId: topics.Optics!.id });
    expect(none.status).toBe("SUCCEEDED");
    const empty = await getDb().note.findFirstOrThrow({
      where: { userId: u.id, topicId: topics.Optics!.id },
    });
    expect(empty.body).toContain("No material about this topic");
  });

  it("remediation practises weak topics and adapts the active plan", async () => {
    const { u, exam, topics } = await setup("agent-remed");
    await call(planVersionsRoute, { method: "POST", cookie: u.cookie, params: { id: exam.id }, body: {} });
    const a = await call<Ok<AssessmentDto>>(createAssessmentRoute, {
      method: "POST",
      cookie: u.cookie,
      body: {
        examId: exam.id,
        title: "Check",
        questions: [
          {
            type: "MCQ",
            topicId: topics.Entropy!.id,
            prompt: "?",
            options: ["a", "b"],
            correctOptionIndex: 0,
          },
        ],
      },
    });
    await call(submitRoute, {
      method: "POST",
      cookie: u.cookie,
      params: { id: a.body.data.id },
      body: {
        expectedSubmissionCount: 0,
        answers: [{ questionId: a.body.data.questions[0]!.id, selectedOptionIndex: 1 }],
      },
    });
    const job = await runToEnd(u, { workflow: "remediation", examId: exam.id });
    expect(job.status, JSON.stringify(job)).toBe("SUCCEEDED");
    const out = job.output as { weakTopics: string[]; assessmentId: string; planVersionId: string };
    expect(out.weakTopics).toEqual(["Entropy"]);
    const quiz = await getDb().assessment.findUniqueOrThrow({
      where: { id: out.assessmentId },
      include: { questions: true },
    });
    expect(quiz.origin).toBe("DETERMINISTIC");
    expect(quiz.questions.every((q) => q.topicId === topics.Entropy!.id)).toBe(true);
    const plan = await getDb().studyPlan.findUniqueOrThrow({ where: { examId: exam.id } });
    expect(plan.activeVersionId).toBe(out.planVersionId);

    const runs = await call<Ok<AgentRunDto[]>>(listRunsRoute, { cookie: u.cookie, query: {} });
    expect(runs.body.data[0]).toMatchObject({ id: job.id, workflow: "remediation", status: "SUCCEEDED" });
  });

  it("rejects runs on other users' exams and topics", async () => {
    const { exam, topics } = await setup("agent-owner");
    const other = await createTestUser("agent-intruder");
    expect((await start(other, { workflow: "weekly_summary", examId: exam.id })).status).toBe(404);
    const otherExam = await createTestExam(other.id);
    expect(
      (await start(other, { workflow: "topic_notes", examId: otherExam.id, topicId: topics.Entropy!.id }))
        .status,
    ).toBe(404);
    expect((await start(other, { workflow: "unknown", examId: otherExam.id })).status).toBe(400);
  });
});
