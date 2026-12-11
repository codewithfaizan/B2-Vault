import { describe, expect, it } from "vitest";
import {
  DELETE as deleteExamRoute,
  GET as getExamRoute,
  PATCH as patchExamRoute,
} from "@/app/api/exams/[id]/route";
import { GET as listExamsRoute, POST as createExamRoute } from "@/app/api/exams/route";
import type { ExamDto } from "@/contracts/exams";
import { getDb } from "@/server/db/client";
import { call, futureDate } from "../helpers/api";
import { createTestSyllabus, createTestUser } from "../helpers/factories";

type Data<T> = { data: T };
type Err = { error: { code: string; message: string; details?: unknown } };

async function createExamApi(cookie: string, body: Record<string, unknown>) {
  return call<Data<ExamDto> & Err>(createExamRoute, { method: "POST", cookie, body });
}

describe("exams (FR-001)", () => {
  it("creates, lists, reads and deletes an exam", async () => {
    const u = await createTestUser("exam");
    const created = await createExamApi(u.cookie, { name: "Calculus", targetDate: futureDate(40) });
    expect(created.status).toBe(201);
    expect(created.body.data).toMatchObject({
      name: "Calculus",
      status: "ACTIVE",
      version: 1,
      daysRemaining: 40,
    });
    const id = created.body.data.id;

    const list = await call<Data<ExamDto[]>>(listExamsRoute, { cookie: u.cookie });
    expect(list.body.data.map((e) => e.id)).toEqual([id]);

    const one = await call<Data<ExamDto>>(getExamRoute, { cookie: u.cookie, params: { id } });
    expect(one.body.data.counts).toEqual({ subjects: 0, topics: 0, documents: 0 });

    expect((await call(deleteExamRoute, { method: "DELETE", cookie: u.cookie, params: { id } })).status).toBe(
      204,
    );
    expect((await call(getExamRoute, { cookie: u.cookie, params: { id } })).status).toBe(404);
  });

  it("rejects past dates, invalid dates and duplicate names", async () => {
    const u = await createTestUser("examval");
    const past = await createExamApi(u.cookie, { name: "Old", targetDate: "2020-01-01" });
    expect(past.status).toBe(400);
    expect(past.body.error.message).toMatch(/past/);
    expect((await createExamApi(u.cookie, { name: "Bad", targetDate: "2026-02-30" })).status).toBe(400);
    expect((await createExamApi(u.cookie, { name: "", targetDate: futureDate(5) })).status).toBe(400);

    expect((await createExamApi(u.cookie, { name: "Dup", targetDate: futureDate(5) })).status).toBe(201);
    const dup = await createExamApi(u.cookie, { name: "Dup", targetDate: futureDate(9) });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe("DUPLICATE");
  });

  it("allows the same exam name for different users", async () => {
    const a = await createTestUser("a");
    const b = await createTestUser("b");
    expect((await createExamApi(a.cookie, { name: "Shared", targetDate: futureDate(5) })).status).toBe(201);
    expect((await createExamApi(b.cookie, { name: "Shared", targetDate: futureDate(5) })).status).toBe(201);
  });

  it("uses optimistic concurrency: one of two concurrent updates with the same version wins", async () => {
    const u = await createTestUser("occ");
    const { body } = await createExamApi(u.cookie, { name: "Race", targetDate: futureDate(20) });
    const id = body.data.id;
    const [r1, r2] = await Promise.all([
      call<Data<{ exam: ExamDto }> & Err>(patchExamRoute, {
        method: "PATCH",
        cookie: u.cookie,
        params: { id },
        body: { expectedVersion: 1, name: "Race A" },
      }),
      call<Data<{ exam: ExamDto }> & Err>(patchExamRoute, {
        method: "PATCH",
        cookie: u.cookie,
        params: { id },
        body: { expectedVersion: 1, name: "Race B" },
      }),
    ]);
    const statuses = [r1.status, r2.status].sort();
    expect(statuses).toEqual([200, 409]);
    const loser = r1.status === 409 ? r1 : r2;
    expect(loser.body.error.details).toEqual({ currentVersion: 2 });
    const final = await getDb().exam.findUniqueOrThrow({ where: { id } });
    expect(final.version).toBe(2);
  });

  it("flags target date changes so the roadmap can be adapted", async () => {
    const u = await createTestUser("date");
    const { body } = await createExamApi(u.cookie, { name: "Moved", targetDate: futureDate(20) });
    const res = await call<Data<{ exam: ExamDto; targetDateChanged: boolean }>>(patchExamRoute, {
      method: "PATCH",
      cookie: u.cookie,
      params: { id: body.data.id },
      body: { expectedVersion: 1, targetDate: futureDate(25) },
    });
    expect(res.status).toBe(200);
    expect(res.body.data.targetDateChanged).toBe(true);
    expect(res.body.data.exam.daysRemaining).toBe(25);
    const past = await call(patchExamRoute, {
      method: "PATCH",
      cookie: u.cookie,
      params: { id: body.data.id },
      body: { expectedVersion: 2, targetDate: "2020-01-01" },
    });
    expect(past.status).toBe(400);
  });

  it("cascades deletes to subjects and topics (foreign key behaviour)", async () => {
    const u = await createTestUser("cascade");
    const { body } = await createExamApi(u.cookie, { name: "Cascade", targetDate: futureDate(20) });
    await createTestSyllabus(u.id, body.data);
    expect(await getDb().syllabusTopic.count({ where: { examId: body.data.id } })).toBe(3);
    await call(deleteExamRoute, { method: "DELETE", cookie: u.cookie, params: { id: body.data.id } });
    expect(await getDb().subject.count({ where: { examId: body.data.id } })).toBe(0);
    expect(await getDb().syllabusTopic.count({ where: { examId: body.data.id } })).toBe(0);
  });
});

describe("HTTP guard (CSRF, content type, validation)", () => {
  it("rejects mutations without a same-origin Origin header", async () => {
    const u = await createTestUser("csrf");
    const missing = await call<Err>(createExamRoute, {
      method: "POST",
      cookie: u.cookie,
      origin: null,
      body: { name: "X", targetDate: futureDate(5) },
    });
    expect(missing.status).toBe(403);
    const evil = await call<Err>(createExamRoute, {
      method: "POST",
      cookie: u.cookie,
      origin: "https://evil.example",
      body: { name: "X", targetDate: futureDate(5) },
    });
    expect(evil.status).toBe(403);
    expect(await getDb().exam.count({ where: { userId: u.id } })).toBe(0);
  });

  it("accepts the request's own origin even when the port differs from APP_URL", async () => {
    const u = await createTestUser("port");
    const res = await call(createExamRoute, {
      method: "POST",
      cookie: u.cookie,
      path: "http://localhost:3001/api/exams",
      origin: "http://localhost:3001",
      body: { name: "Port", targetDate: futureDate(5) },
    });
    expect(res.status).toBe(201);
  });

  it("rejects non-JSON bodies, malformed JSON and invalid ids", async () => {
    const u = await createTestUser("ctype");
    const form = await call(createExamRoute, {
      method: "POST",
      cookie: u.cookie,
      rawBody: "name=x",
      headers: { "content-type": "application/x-www-form-urlencoded" },
    });
    expect(form.status).toBe(415);
    const bad = await call<Err>(createExamRoute, {
      method: "POST",
      cookie: u.cookie,
      rawBody: "{not json",
      headers: { "content-type": "application/json" },
    });
    expect(bad.status).toBe(400);
    const badId = await call<Err>(getExamRoute, { cookie: u.cookie, params: { id: "../../etc/passwd" } });
    expect(badId.status).toBe(400);
    expect(badId.body.error.code).toBe("VALIDATION_ERROR");
  });

  it("returns a request id on every response", async () => {
    const res = await call(listExamsRoute, { headers: { "x-request-id": "req-123" } });
    expect(res.status).toBe(401);
    expect(res.headers.get("x-request-id")).toBe("req-123");
    expect((res.body as Err & { error: { requestId: string } }).error.requestId).toBe("req-123");
  });
});
