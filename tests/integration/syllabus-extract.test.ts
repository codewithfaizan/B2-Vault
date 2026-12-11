import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { POST as consentRoute } from "@/app/api/ai/consent/route";
import { POST as extractRoute } from "@/app/api/exams/[id]/syllabus/extract/route";
import { POST as importRoute } from "@/app/api/exams/[id]/syllabus/import/route";
import { GET as syllabusRoute } from "@/app/api/exams/[id]/syllabus/route";
import { GET as searchRoute } from "@/app/api/search/route";
import { AI_CONSENT_VERSION } from "@/contracts/ai";
import type { SyllabusImportResultDto, SyllabusPreviewDto } from "@/contracts/planning";
import type { SyllabusDto } from "@/contracts/syllabus";
import { setAiProviderForTesting } from "@/server/ai/provider";
import { getDb } from "@/server/db/client";
import { call } from "../helpers/api";
import { processQueue, uploadFile } from "../helpers/documents";
import { createTestExam, createTestUser, type TestUser } from "../helpers/factories";

type Ok<T> = { data: T };
type Err = { error: { code: string } };

const SYLLABUS = `# Physics Syllabus

## Mechanics (40%)

### Kinematics
- Displacement and velocity
- Projectile motion

### Dynamics

## Thermodynamics (60%)

### Heat transfer
### Entropy
`;

beforeEach(async () => {
  await getDb().aIRequest.deleteMany({});
});
afterEach(() => setAiProviderForTesting(undefined));

async function setup(prefix: string) {
  const u = await createTestUser(prefix);
  const exam = await createTestExam(u.id);
  const up = await uploadFile(u.cookie, "syllabus.md", new TextEncoder().encode(SYLLABUS), {
    kind: "SYLLABUS",
    examId: exam.id,
  });
  expect(up.status).toBe(201);
  await processQueue();
  return { u, exam, documentId: up.body.data.id };
}

const extract = (u: TestUser, examId: string, body: object) =>
  call<Ok<SyllabusPreviewDto> & Err>(extractRoute, {
    method: "POST",
    cookie: u.cookie,
    params: { id: examId },
    body,
  });

describe("syllabus extraction and import (FR-003)", () => {
  it("indexes an outline-only syllabus (headings without body text)", async () => {
    const { u, documentId } = await setup("syl-outline");
    const doc = await getDb().document.findUniqueOrThrow({ where: { id: documentId } });
    expect(doc.status).toBe("READY");
    const s = await call<Ok<Array<{ documentId: string }>>>(searchRoute, {
      cookie: u.cookie,
      query: { q: "entropy" },
    });
    expect(s.body.data.map((r) => r.documentId)).toContain(documentId);
  });

  it("previews a deterministic extraction without writing anything, then imports it idempotently", async () => {
    const { u, exam, documentId } = await setup("syl-det");
    const r = await extract(u, exam.id, { documentId, method: "deterministic" });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const p = r.body.data;
    expect(p.draft.subjects.map((s) => [s.name, s.officialWeight])).toEqual([
      ["Mechanics", 40],
      ["Thermodynamics", 60],
    ]);
    expect(p.draft.subjects[0]!.topics[0]).toMatchObject({
      title: "Kinematics",
      children: [{ title: "Displacement and velocity" }, { title: "Projectile motion" }],
    });
    expect(p.stats).toMatchObject({ subjects: 2, topics: 6, existingMatches: 0 });
    expect(await getDb().syllabusTopic.count({ where: { examId: exam.id } })).toBe(0); // preview writes nothing

    const imp = await call<Ok<SyllabusImportResultDto>>(importRoute, {
      method: "POST",
      cookie: u.cookie,
      params: { id: exam.id },
      body: { ...p.draft, source: "EXTRACTED" },
    });
    expect(imp.status).toBe(201);
    expect(imp.body.data).toEqual({ subjectsCreated: 2, topicsCreated: 6, skippedDuplicates: 0 });

    const syl = await call<Ok<SyllabusDto>>(syllabusRoute, { cookie: u.cookie, params: { id: exam.id } });
    const mech = syl.body.data.subjects.find((s) => s.name === "Mechanics")!;
    expect(mech.officialWeight).toBe(40);
    const kin = mech.topics.find((t) => t.title === "Kinematics")!;
    expect(
      mech.topics
        .filter((t) => t.parentId === kin.id)
        .map((t) => t.title)
        .sort(),
    ).toEqual(["Displacement and velocity", "Projectile motion"]);
    expect(kin.source).toBe("EXTRACTED");

    const again = await call<Ok<SyllabusImportResultDto>>(importRoute, {
      method: "POST",
      cookie: u.cookie,
      params: { id: exam.id },
      body: p.draft,
    });
    expect(again.body.data).toEqual({ subjectsCreated: 0, topicsCreated: 0, skippedDuplicates: 6 });
    expect((await extract(u, exam.id, { documentId })).body.data.stats.existingMatches).toBe(6);
  });

  it("AI extraction requires consent, then returns a validated draft for review", async () => {
    const { u, exam, documentId } = await setup("syl-ai");
    const denied = await extract(u, exam.id, { documentId, method: "ai" });
    expect(denied.status).toBe(403);
    expect(denied.body.error.code).toBe("AI_CONSENT_REQUIRED");

    await call(consentRoute, { method: "POST", cookie: u.cookie, body: { version: AI_CONSENT_VERSION } });
    const r = await extract(u, exam.id, { documentId, method: "ai" });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.data.method).toBe("ai");
    expect(r.body.data.aiRequestId).not.toBeNull();
    expect(r.body.data.stats.topics).toBeGreaterThan(0);
    expect(await getDb().syllabusTopic.count({ where: { examId: exam.id } })).toBe(0);
  });

  it("rejects invalid drafts, unprocessed documents and other users' documents", async () => {
    const { u, exam, documentId } = await setup("syl-bad");
    const bad = await call<Err>(importRoute, {
      method: "POST",
      cookie: u.cookie,
      params: { id: exam.id },
      body: { subjects: [{ name: "", topics: [] }] },
    });
    expect(bad.status).toBe(400);

    await getDb().document.update({ where: { id: documentId }, data: { status: "PROCESSING" } });
    expect((await extract(u, exam.id, { documentId })).status).toBe(409);

    const other = await createTestUser("syl-other");
    const otherExam = await createTestExam(other.id);
    expect((await extract(other, otherExam.id, { documentId })).status).toBe(404);
    expect((await extract(other, exam.id, { documentId })).status).toBe(404);
  });
});
