import { mkdtempSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { strToU8, unzipSync, zipSync } from "fflate";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { GET as exportRoute } from "@/app/api/export/obsidian/route";
import { GET as vaultStatusRoute, POST as syncRoute } from "@/app/api/export/obsidian/sync/route";
import { POST as importRoute } from "@/app/api/import/markdown/route";
import { DELETE as deleteMemoryRoute, PATCH as patchMemoryRoute } from "@/app/api/memory/[id]/route";
import { GET as listMemoryRoute, POST as upsertMemoryRoute } from "@/app/api/memory/route";
import { POST as restoreRoute } from "@/app/api/notes/[id]/restore/route";
import {
  DELETE as deleteNoteRoute,
  GET as getNoteRoute,
  PATCH as patchNoteRoute,
} from "@/app/api/notes/[id]/route";
import { GET as versionsRoute } from "@/app/api/notes/[id]/versions/route";
import { GET as listNotesRoute, POST as createNoteRoute } from "@/app/api/notes/route";
import type {
  ImportResultDto,
  MemoryItemDto,
  NoteDto,
  NoteSummaryDto,
  NoteVersionDto,
  VaultStatusDto,
  VaultSyncResultDto,
} from "@/contracts/notes";
import { resetEnvCache } from "@/server/config/env";
import { getDb } from "@/server/db/client";
import { splitFrontMatter } from "@/server/documents/extract-markdown";
import { generatePlanVersion } from "@/server/modules/planning/service";
import { BASE, call } from "../helpers/api";
import { processQueue } from "../helpers/documents";
import { createTestExam, createTestSyllabus, createTestUser, type TestUser } from "../helpers/factories";

type Ok<T> = { data: T };
type Err = { error: { code: string; message: string } };

const createNote = (u: TestUser, body: Record<string, unknown>) =>
  call<Ok<NoteDto>>(createNoteRoute, { method: "POST", cookie: u.cookie, body });

async function download(u: TestUser, query: Record<string, string> = {}) {
  const url = new URL("/api/export/obsidian", BASE);
  for (const [k, v] of Object.entries(query)) url.searchParams.set(k, v);
  const res = await exportRoute(new Request(url, { headers: { cookie: u.cookie } }), {
    params: Promise.resolve({}),
  });
  return { res, files: res.ok ? unzipSync(new Uint8Array(await res.arrayBuffer())) : {} };
}

function importFiles(
  u: TestUser,
  files: Array<[string, Uint8Array | string]>,
  fields: Record<string, string> = {},
) {
  const form = new FormData();
  for (const [name, content] of files)
    form.append("files", new File([typeof content === "string" ? content : Buffer.from(content)], name));
  for (const [k, v] of Object.entries(fields)) form.set(k, v);
  return call<Ok<ImportResultDto> & Err>(importRoute, { method: "POST", cookie: u.cookie, rawBody: form });
}

describe("notes API", () => {
  it("creates, versions, detects stale edits, restores and deletes", async () => {
    const u = await createTestUser("notes");
    const created = await createNote(u, {
      title: "Entropy",
      body: "v1 body",
      frontmatter: { tags: ["thermo"] },
    });
    expect(created.status).toBe(201);
    const n = created.body.data;
    expect(n).toMatchObject({ slug: "entropy", version: 1, source: "MANUAL" });

    const p = (body: Record<string, unknown>) =>
      call<Ok<NoteDto> & Err>(patchNoteRoute, {
        method: "PATCH",
        cookie: u.cookie,
        params: { id: n.id },
        body,
      });
    const v2 = await p({ body: "v2 body", expectedVersion: 1 });
    expect(v2.body.data.version).toBe(2);
    // A second tab still holding version 1 is rejected instead of silently overwriting.
    const stale = await p({ body: "stale", expectedVersion: 1 });
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe("CONFLICT");
    // Unchanged content does not create a version.
    expect((await p({ body: "v2 body", expectedVersion: 2 })).body.data.version).toBe(2);

    const versions = await call<Ok<NoteVersionDto[]>>(versionsRoute, {
      cookie: u.cookie,
      params: { id: n.id },
    });
    expect(versions.body.data.map((v) => v.version)).toEqual([2, 1]);

    const restored = await call<Ok<NoteDto>>(restoreRoute, {
      method: "POST",
      cookie: u.cookie,
      params: { id: n.id },
      body: { version: 1, expectedVersion: 2 },
    });
    expect(restored.body.data).toMatchObject({ version: 3, body: "v1 body" });

    const list = await call<Ok<NoteSummaryDto[]>>(listNotesRoute, { cookie: u.cookie, query: { q: "v1" } });
    expect(list.body.data.map((x) => x.id)).toEqual([n.id]);

    // Another user cannot see or change it.
    const other = await createTestUser("notes-other");
    expect((await call(getNoteRoute, { cookie: other.cookie, params: { id: n.id } })).status).toBe(404);
    expect(
      (await call(deleteNoteRoute, { method: "DELETE", cookie: other.cookie, params: { id: n.id } })).status,
    ).toBe(404);

    expect(
      (await call(deleteNoteRoute, { method: "DELETE", cookie: u.cookie, params: { id: n.id } })).status,
    ).toBe(204);
    expect((await call(getNoteRoute, { cookie: u.cookie, params: { id: n.id } })).status).toBe(404);
  });

  it("gives titles unique slugs and rejects invalid front matter", async () => {
    const u = await createTestUser("notes-slug");
    expect((await createNote(u, { title: "Same" })).body.data.slug).toBe("same");
    expect((await createNote(u, { title: "Same" })).body.data.slug).toBe("same-2");
    const bad = await call<Err>(createNoteRoute, {
      method: "POST",
      cookie: u.cookie,
      body: { title: "x", frontmatter: { "bad key": "v" } },
    });
    expect(bad.status).toBe(400);
  });
});

describe("memory API", () => {
  it("lets the learner read, edit and delete everything remembered", async () => {
    const u = await createTestUser("memory");
    const up = await call<Ok<MemoryItemDto>>(upsertMemoryRoute, {
      method: "POST",
      cookie: u.cookie,
      body: { category: "USER_PREFERENCE", key: "study time", value: "Mornings" },
    });
    expect(up.status).toBe(200);
    const again = await call<Ok<MemoryItemDto>>(upsertMemoryRoute, {
      method: "POST",
      cookie: u.cookie,
      body: { category: "USER_PREFERENCE", key: "study time", value: "Evenings" },
    });
    expect(again.body.data.id).toBe(up.body.data.id);

    const edited = await call<Ok<MemoryItemDto>>(patchMemoryRoute, {
      method: "PATCH",
      cookie: u.cookie,
      params: { id: up.body.data.id },
      body: { value: "Late evenings" },
    });
    expect(edited.body.data).toMatchObject({ value: "Late evenings", source: "USER" });

    const list = await call<Ok<MemoryItemDto[]>>(listMemoryRoute, {
      cookie: u.cookie,
      query: { category: "USER_PREFERENCE" },
    });
    expect(list.body.data).toHaveLength(1);

    const other = await createTestUser("memory-other");
    expect(
      (
        await call(patchMemoryRoute, {
          method: "PATCH",
          cookie: other.cookie,
          params: { id: up.body.data.id },
          body: { value: "x" },
        })
      ).status,
    ).toBe(404);
    expect(
      (await call(deleteMemoryRoute, { method: "DELETE", cookie: u.cookie, params: { id: up.body.data.id } }))
        .status,
    ).toBe(204);
    const events = await getDb().auditEvent.findMany({ where: { userId: u.id, resourceType: "MemoryItem" } });
    expect(events.map((e) => e.action).sort()).toEqual([
      "memory.create",
      "memory.delete",
      "memory.update",
      "memory.update",
    ]);
  });
});

async function seedWorkspace(prefix: string) {
  const u = await createTestUser(prefix);
  const exam = await createTestExam(u.id, { name: "Physics Finals" });
  const { topics } = await createTestSyllabus(u.id, exam);
  await generatePlanVersion(getDb(), u.id, exam.id, { reason: "INITIAL", activate: true });
  const note = (
    await createNote(u, {
      title: "Kinematics notes",
      body: "# Kinematics\n\nSee [[Dynamics]].\n",
      examId: exam.id,
      topicId: topics.Kinematics!.id,
      frontmatter: { tags: ["physics"] },
    })
  ).body.data;
  return { u, exam, topics, note };
}

describe("Markdown / Obsidian export", () => {
  it("downloads a zip with front matter, roadmaps and wikilinks; scoped to the user", async () => {
    const { u, note } = await seedWorkspace("export");
    const { res, files } = await download(u);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/zip");
    const names = Object.keys(files).sort();
    expect(names).toEqual([
      "PersonalAIWorkspace/Exams/physics-finals.md",
      "PersonalAIWorkspace/Index.md",
      "PersonalAIWorkspace/Notes/kinematics-notes.md",
      "PersonalAIWorkspace/Roadmaps/physics-finals-roadmap.md",
    ]);
    const md = new TextDecoder().decode(files["PersonalAIWorkspace/Notes/kinematics-notes.md"]);
    expect(splitFrontMatter(md).data).toMatchObject({
      paw_id: note.id,
      paw_version: 1,
      exam: "Physics Finals",
    });
    const exam = new TextDecoder().decode(files["PersonalAIWorkspace/Exams/physics-finals.md"]);
    expect(exam).toContain("[[PersonalAIWorkspace/Notes/kinematics-notes|Kinematics]]");
    const roadmap = new TextDecoder().decode(files["PersonalAIWorkspace/Roadmaps/physics-finals-roadmap.md"]);
    expect(roadmap).toMatch(/- \[ \] .+\(\w+, \d+ min\)/);

    // A different user's export contains none of it.
    const other = await createTestUser("export-other");
    expect(Object.keys((await download(other)).files)).toEqual(["PersonalAIWorkspace/Index.md"]);
  });
});

describe("Obsidian vault sync", () => {
  let vault: string;
  beforeEach(() => {
    vault = mkdtempSync(path.join(os.tmpdir(), "paw-vault-"));
    process.env.OBSIDIAN_VAULT_PATH = vault;
    resetEnvCache();
  });
  afterEach(() => {
    delete process.env.OBSIDIAN_VAULT_PATH;
    resetEnvCache();
  });

  const sync = (u: TestUser, body: Record<string, unknown> = {}) =>
    call<Ok<VaultSyncResultDto> & Err>(syncRoute, { method: "POST", cookie: u.cookie, body });
  const notePath = () => path.join(vault, "PersonalAIWorkspace", "Notes", "kinematics-notes.md");

  it("writes files, is idempotent, and never overwrites a file edited in the vault", async () => {
    const { u, note } = await seedWorkspace("vault");
    const first = await sync(u);
    expect(first.status).toBe(200);
    expect(first.body.data.written).toHaveLength(4);
    expect(first.body.data.conflicts).toEqual([]);
    expect((await readFile(notePath(), "utf8")).startsWith("---\n")).toBe(true);

    const second = await sync(u);
    expect(second.body.data).toMatchObject({ written: [], conflicts: [] });
    expect(second.body.data.unchanged).toHaveLength(4);

    // The app changes the note → the untouched vault file is updated.
    await call(patchNoteRoute, {
      method: "PATCH",
      cookie: u.cookie,
      params: { id: note.id },
      body: { body: "# Kinematics\n\nUpdated in app.\n", expectedVersion: 1 },
    });
    expect((await sync(u)).body.data.written).toEqual(["Notes/kinematics-notes.md"]);

    // The learner edits the file in Obsidian, and the app changes the note again.
    const edited = (await readFile(notePath(), "utf8")).replace("Updated in app.", "Edited in Obsidian.");
    await writeFile(notePath(), edited);
    await call(patchNoteRoute, {
      method: "PATCH",
      cookie: u.cookie,
      params: { id: note.id },
      body: { title: "Kinematics notes", body: "# Kinematics\n\nApp edit 2.\n", expectedVersion: 2 },
    });
    const conflict = await sync(u);
    expect(conflict.body.data.conflicts).toEqual([
      { path: "Notes/kinematics-notes.md", reason: "modified_in_vault", importable: true },
    ]);
    expect(await readFile(notePath(), "utf8")).toBe(edited); // untouched

    // Resolution: take the vault's edits into the note, then rewrite the file.
    const resolved = await sync(u, {
      resolutions: [{ path: "Notes/kinematics-notes.md", action: "import" }],
    });
    expect(resolved.body.data.imported).toEqual(["Notes/kinematics-notes.md"]);
    expect(resolved.body.data.conflicts).toEqual([]);
    const n = await call<Ok<NoteDto>>(getNoteRoute, { cookie: u.cookie, params: { id: note.id } });
    expect(n.body.data.body).toContain("Edited in Obsidian.");
    expect(n.body.data.version).toBe(4);
    expect(await readFile(notePath(), "utf8")).toContain("paw_version: 4");

    const status = await call<Ok<VaultStatusDto>>(vaultStatusRoute, { cookie: u.cookie });
    expect(status.body.data).toMatchObject({ configured: true, trackedFiles: 4 });
    expect(status.body.data.folder).toBe(`${path.basename(vault)}/PersonalAIWorkspace`);
  });

  it("treats pre-existing files as conflicts and overwrites only on explicit resolution", async () => {
    const { u } = await seedWorkspace("vault-pre");
    await mkdir(path.dirname(notePath()), { recursive: true });
    await writeFile(notePath(), "my own file");
    const r = await sync(u);
    expect(r.body.data.conflicts).toEqual([
      { path: "Notes/kinematics-notes.md", reason: "not_created_by_app", importable: false },
    ]);
    expect(await readFile(notePath(), "utf8")).toBe("my own file");
    const o = await sync(u, { resolutions: [{ path: "Notes/kinematics-notes.md", action: "overwrite" }] });
    expect(o.body.data.written).toEqual(["Notes/kinematics-notes.md"]);
    expect(await readFile(notePath(), "utf8")).toContain("paw_type: note");
  });

  it("is unavailable when no vault is configured", async () => {
    delete process.env.OBSIDIAN_VAULT_PATH;
    resetEnvCache();
    const u = await createTestUser("vault-none");
    const r = await sync(u);
    expect(r.status).toBe(409);
    expect(r.body.error.message).toMatch(/OBSIDIAN_VAULT_PATH/);
  });
});

describe("Markdown import", () => {
  it("imports files and a zipped vault idempotently, indexes them, and skips unsafe entries", async () => {
    const u = await createTestUser("import");
    const vaultZip = zipSync({
      "Vault/Physics/Optics.md": strToU8(
        "---\ntags: [light]\naliases: [Lenses]\n---\n# Optics\n\nRefraction bends light. See [[Waves]].\n",
      ),
      "Vault/.obsidian/workspace.md": strToU8("hidden"),
      "Vault/image.png": strToU8("png"),
    });
    const r = await importFiles(u, [
      ["Waves.md", "# Waves\n\nA wave carries energy.\n"],
      ["vault.zip", vaultZip],
      ["notes.txt", "plain"],
    ]);
    expect(r.status).toBe(200);
    const byPath = Object.fromEntries(r.body.data.files.map((f) => [f.path, f]));
    expect(byPath["Waves.md"]!.status).toBe("created");
    expect(byPath["Vault/Physics/Optics.md"]!.status).toBe("created");
    expect(byPath["Vault/Physics/Optics.md"]!.documentId).toBeTruthy();
    expect(byPath["notes.txt"]!.status).toBe("skipped");
    expect(Object.keys(byPath)).not.toContain("Vault/.obsidian/workspace.md");

    const optics = await call<Ok<NoteDto>>(getNoteRoute, {
      cookie: u.cookie,
      params: { id: byPath["Vault/Physics/Optics.md"]!.noteId! },
    });
    expect(optics.body.data).toMatchObject({
      title: "Optics",
      source: "IMPORTED",
      frontmatter: { tags: ["light"], aliases: ["Lenses"] },
    });

    // Imported notes become searchable documents.
    await processQueue();
    const docs = await getDb().document.findMany({
      where: { userId: u.id },
      select: { status: true, kind: true },
    });
    expect(docs).toHaveLength(2);
    expect(docs.every((d) => d.status === "READY" && d.kind === "NOTES")).toBe(true);

    // Re-importing the same content changes nothing.
    const again = await importFiles(u, [["Waves.md", "# Waves\n\nA wave carries energy.\n"]]);
    expect(again.body.data.files[0]).toMatchObject({ status: "unchanged" });
    expect(await getDb().note.count({ where: { userId: u.id } })).toBe(2);
  });

  it("round-trips an exported note and refuses to apply a stale export", async () => {
    const { u, note } = await seedWorkspace("roundtrip");
    const { files } = await download(u);
    const exported = new TextDecoder().decode(files["PersonalAIWorkspace/Notes/kinematics-notes.md"]);

    // Unchanged export → unchanged.
    const same = await importFiles(u, [["kinematics-notes.md", exported]], { asDocuments: "false" });
    expect(same.body.data.files[0]).toMatchObject({ status: "unchanged", noteId: note.id });

    // Edited export → updates the same note (no duplicate).
    const edited = exported.replace("See [[Dynamics]].", "See [[Dynamics]] and [[Statics]].");
    const upd = await importFiles(u, [["kinematics-notes.md", edited]], { asDocuments: "false" });
    expect(upd.body.data.files[0]).toMatchObject({ status: "updated", noteId: note.id });
    expect(await getDb().note.count({ where: { userId: u.id } })).toBe(1);

    // The same (now stale, paw_version 1) export edited differently → conflict, nothing changes.
    const stale = exported.replace("See [[Dynamics]].", "Different edit.");
    const c = await importFiles(u, [["kinematics-notes.md", stale]], { asDocuments: "false" });
    expect(c.body.data.files[0]!.status).toBe("conflict");
    const n = await call<Ok<NoteDto>>(getNoteRoute, { cookie: u.cookie, params: { id: note.id } });
    expect(n.body.data.body).toContain("[[Statics]]");

    // Another user importing the file cannot touch the note: it becomes their own new note.
    const other = await createTestUser("roundtrip-other");
    const o = await importFiles(other, [["kinematics-notes.md", edited]], { asDocuments: "false" });
    expect(o.body.data.files[0]!.status).toBe("created");
    expect(o.body.data.files[0]!.noteId).not.toBe(note.id);
  });

  it("rejects requests without files", async () => {
    const u = await createTestUser("import-empty");
    const r = await call<Err>(importRoute, { method: "POST", cookie: u.cookie, rawBody: new FormData() });
    expect(r.status).toBe(400);
  });
});
