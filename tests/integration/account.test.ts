import { unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { GET as exportRoute } from "@/app/api/account/export/route";
import { DELETE as deleteAccountRoute } from "@/app/api/account/route";
import { GET as auditRoute } from "@/app/api/audit/route";
import { GET as meRoute } from "@/app/api/auth/me/route";
import { POST as createNoteRoute } from "@/app/api/notes/route";
import { PATCH as profileRoute } from "@/app/api/profile/route";
import { DELETE_CONFIRMATION, type AuditEventDto } from "@/contracts/account";
import { getDb } from "@/server/db/client";
import { getStorage } from "@/server/storage";
import { BASE, call } from "../helpers/api";
import { uploadFile } from "../helpers/documents";
import { createTestExam, createTestUser, type TestUser } from "../helpers/factories";

type Ok<T> = { data: T };
type Err = { error: { code: string; message: string } };

async function downloadAccount(u: TestUser) {
  const res = await exportRoute(
    new Request(new URL("/api/account/export", BASE), { headers: { cookie: u.cookie } }),
    {
      params: Promise.resolve({}),
    },
  );
  return { res, files: res.ok ? unzipSync(new Uint8Array(await res.arrayBuffer())) : {} };
}

const del = (u: TestUser, body: Record<string, unknown>) =>
  call<Err>(deleteAccountRoute, { method: "DELETE", cookie: u.cookie, body });

describe("account export", () => {
  it("contains all user data and original files, but no secrets", async () => {
    const u = await createTestUser("acct-export");
    const exam = await createTestExam(u.id, { name: "Chemistry" });
    const up = await uploadFile(u.cookie, "notes.md", new TextEncoder().encode("# Acids\n\npH below 7.\n"), {
      examId: exam.id,
    });
    await call(createNoteRoute, {
      method: "POST",
      cookie: u.cookie,
      body: { title: "Bases", body: "pH above 7" },
    });

    const { res, files } = await downloadAccount(u);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-disposition")).toMatch(/attachment; filename="study-workspace-account-/);
    const names = Object.keys(files);
    expect(names).toContain("README.txt");
    expect(names).toContain(`documents/${up.body.data.id}-notes.md`);
    expect(names).toContain("markdown/PersonalAIWorkspace/Notes/bases.md");
    expect(new TextDecoder().decode(files[`documents/${up.body.data.id}-notes.md`])).toContain("pH below 7");

    const json = new TextDecoder().decode(files["account.json"]);
    const data = JSON.parse(json) as Record<string, unknown> & {
      user: { email: string };
      exams: Array<{ name: string }>;
    };
    expect(data.format).toBe("paw-account-export/1");
    expect(data.user.email).toBe(u.email);
    expect(data.exams.map((e) => e.name)).toEqual(["Chemistry"]);
    expect(json).not.toMatch(/passwordHash|tokenHash|scrypt|\$argon/i);
    expect(json).not.toContain(u.cookie.split("=")[1]!);

    // Another user's export has none of it.
    const other = await createTestUser("acct-export-other");
    const otherJson = new TextDecoder().decode((await downloadAccount(other)).files["account.json"]);
    expect(otherJson).not.toContain("Chemistry");
  });

  it("is rate limited with Retry-After", async () => {
    const u = await createTestUser("acct-export-limit");
    for (let i = 0; i < 5; i++) expect((await downloadAccount(u)).res.status).toBe(200);
    const { res } = await downloadAccount(u);
    expect(res.status).toBe(429);
    expect(Number(res.headers.get("retry-after"))).toBeGreaterThan(0);
  });
});

describe("account deletion", () => {
  it("requires the password and the typed confirmation", async () => {
    const u = await createTestUser("acct-del-guard");
    expect((await del(u, { password: "correct-horse-battery", confirmation: "delete" })).status).toBe(400);
    const wrong = await del(u, { password: "wrong-password", confirmation: DELETE_CONFIRMATION });
    expect(wrong.status).toBe(403);
    expect(await getDb().user.count({ where: { id: u.id } })).toBe(1);
    expect(await getDb().auditEvent.count({ where: { userId: u.id, action: "account.delete_failed" } })).toBe(
      1,
    );
    // Cross-site requests are rejected before anything else.
    const csrf = await call<Err>(deleteAccountRoute, {
      method: "DELETE",
      cookie: u.cookie,
      origin: "https://evil.example",
      body: { password: "correct-horse-battery", confirmation: DELETE_CONFIRMATION },
    });
    expect(csrf.status).toBe(403);
    expect(await getDb().user.count({ where: { id: u.id } })).toBe(1);
  });

  it("throttles repeated wrong passwords", async () => {
    const u = await createTestUser("acct-del-throttle");
    for (let i = 0; i < 5; i++) await del(u, { password: `wrong-${i}`, confirmation: DELETE_CONFIRMATION });
    const r = await del(u, { password: "correct-horse-battery", confirmation: DELETE_CONFIRMATION });
    expect(r.status).toBe(429);
    expect(await getDb().user.count({ where: { id: u.id } })).toBe(1);
  });

  it("removes every row and stored file, ends the session, and leaves other users alone", async () => {
    const u = await createTestUser("acct-del");
    const exam = await createTestExam(u.id);
    const up = await uploadFile(u.cookie, "f.txt", new TextEncoder().encode("delete me please"), {
      examId: exam.id,
    });
    const doc = await getDb().document.findUniqueOrThrow({ where: { id: up.body.data.id } });
    expect(await getStorage().exists(doc.storageKey)).toBe(true);
    const other = await createTestUser("acct-del-other");
    const otherExam = await createTestExam(other.id);

    const r = await call(deleteAccountRoute, {
      method: "DELETE",
      cookie: u.cookie,
      body: { password: "correct-horse-battery", confirmation: DELETE_CONFIRMATION },
    });
    expect(r.status).toBe(204);
    expect(r.setCookies.join(";")).toMatch(/Max-Age=0/i);

    const db = getDb();
    expect(await db.user.count({ where: { id: u.id } })).toBe(0);
    for (const n of [
      await db.exam.count({ where: { userId: u.id } }),
      await db.document.count({ where: { userId: u.id } }),
      await db.session.count({ where: { userId: u.id } }),
      await db.agentJob.count({ where: { userId: u.id } }),
      await db.auditEvent.count({ where: { userId: u.id } }),
    ])
      expect(n).toBe(0);
    expect(await getStorage().exists(doc.storageKey)).toBe(false);
    expect((await call(meRoute, { cookie: u.cookie })).status).toBe(401);
    // The deletion itself is recorded without personal data.
    const record = await db.auditEvent.findFirst({
      where: { action: "account.delete" },
      orderBy: { createdAt: "desc" },
    });
    expect(record).toMatchObject({ userId: null });
    expect(JSON.stringify(record)).not.toContain(u.email);
    // Other user untouched.
    expect(await db.exam.count({ where: { id: otherExam.id } })).toBe(1);
  });
});

describe("audit log", () => {
  it("lists only the user's own events, newest first, with pagination", async () => {
    const u = await createTestUser("audit");
    await call(profileRoute, { method: "PATCH", cookie: u.cookie, body: { goals: "Pass" } });
    await createTestExam(u.id);
    const other = await createTestUser("audit-other");
    await createTestExam(other.id);

    const page = await call<Ok<AuditEventDto[]>>(auditRoute, { cookie: u.cookie, query: { limit: "2" } });
    expect(page.status).toBe(200);
    expect(page.body.data.map((e) => e.action)).toEqual(["exam.create", "profile.update"]);
    const rest = await call<Ok<AuditEventDto[]>>(auditRoute, {
      cookie: u.cookie,
      query: { before: page.body.data[1]!.createdAt },
    });
    expect(rest.body.data.map((e) => e.action)).toEqual(["auth.register"]);
    // Metadata never contains content.
    expect(JSON.stringify(page.body.data)).not.toContain("Pass");
  });
});
