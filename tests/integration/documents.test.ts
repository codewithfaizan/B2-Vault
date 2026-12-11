import { afterEach, describe, expect, it } from "vitest";
import { DELETE as deleteDocRoute, GET as getDocRoute } from "@/app/api/documents/[id]/route";
import { GET as fileRoute } from "@/app/api/documents/[id]/file/route";
import { POST as reprocessRoute } from "@/app/api/documents/[id]/reprocess/route";
import { GET as chunksRoute } from "@/app/api/documents/[id]/chunks/route";
import { GET as searchRoute } from "@/app/api/search/route";
import type { ChunkDto, DocumentDto, SearchResultDto } from "@/contracts/documents";
import { resetEnvCache } from "@/server/config/env";
import { getDb } from "@/server/db/client";
import { getStorage, setStorageForTesting } from "@/server/storage";
import { LocalStorage } from "@/server/storage/local";
import { StorageError, type StoragePort } from "@/server/storage/types";
import { call } from "../helpers/api";
import { processQueue, uploadFile } from "../helpers/documents";
import { createTestExam, createTestUser } from "../helpers/factories";
import { corruptPdf, encryptedPdf, scannedPdf, studyGuidePdf } from "../fixtures/pdf-factory";

const enc = (s: string) => new TextEncoder().encode(s);
type Data<T> = { data: T };

afterEach(() => {
  setStorageForTesting(undefined);
  delete process.env.UPLOAD_MAX_BYTES;
  resetEnvCache();
});

async function docStatus(id: string) {
  return getDb().document.findUniqueOrThrow({ where: { id } });
}

describe("document ingestion (FR-002, FR-010, FR-011)", () => {
  it("uploads a PDF, processes it in the background, and finds it with page + heading references", async () => {
    const u = await createTestUser("docs");
    const exam = await createTestExam(u.id);
    const up = await uploadFile(u.cookie, "physics-guide.pdf", studyGuidePdf(), {
      kind: "TEXTBOOK",
      examId: exam.id,
    });
    expect(up.status).toBe(201);
    expect(up.body.data).toMatchObject({
      status: "QUEUED",
      kind: "TEXTBOOK",
      title: "physics-guide",
      examId: exam.id,
    });
    expect(up.body.data.latestJob?.status).toBe("QUEUED");

    const drained = await processQueue();
    expect(drained.outcomes.SUCCEEDED).toBeGreaterThanOrEqual(1);
    const doc = await call<Data<DocumentDto>>(getDocRoute, {
      cookie: u.cookie,
      params: { id: up.body.data.id },
    });
    expect(doc.body.data).toMatchObject({ status: "READY", pageCount: 3, outdated: false });
    expect(doc.body.data.chunkCount).toBeGreaterThanOrEqual(3);
    expect(doc.body.data.latestJob?.status).toBe("SUCCEEDED");

    const search = await call<Data<SearchResultDto[]>>(searchRoute, {
      cookie: u.cookie,
      query: { q: "entropy isolated system" },
    });
    expect(search.status).toBe(200);
    const top = search.body.data[0]!;
    expect(top).toMatchObject({ documentId: up.body.data.id, pageStart: 1, matchType: "fulltext" });
    expect(top.headingPath).toContain("1.2 Entropy");
    expect(top.snippet).toMatch(/⟦[Ee]ntropy⟧/);

    // Stemming: "velocities" finds "Velocity" on page 2.
    const stem = await call<Data<SearchResultDto[]>>(searchRoute, {
      cookie: u.cookie,
      query: { q: "velocities" },
    });
    expect(stem.body.data[0]).toMatchObject({ pageStart: 2 });
    expect(stem.body.data[0]!.headingPath).toContain("Kinematics");

    const chunks = await call<Data<{ total: number; chunks: ChunkDto[] }>>(chunksRoute, {
      cookie: u.cookie,
      params: { id: up.body.data.id },
    });
    expect(chunks.body.data.total).toBe(doc.body.data.chunkCount);
    expect(chunks.body.data.chunks.map((c) => c.ordinal)).toEqual([...Array(chunks.body.data.total).keys()]);
  });

  it("indexes Markdown and TXT, filters search by exam and kind, and isolates users", async () => {
    const u = await createTestUser("mdtxt");
    const other = await createTestUser("other");
    const exam = await createTestExam(u.id);
    await uploadFile(u.cookie, "notes.md", enc("# Optics\n\nRefraction bends light at boundaries."), {
      examId: exam.id,
      kind: "NOTES",
    });
    await uploadFile(
      u.cookie,
      "paper.txt",
      enc("QUESTION 1\n\nExplain refraction of light with a diagram."),
      { kind: "PAST_PAPER" },
    );
    await processQueue();

    const all = await call<Data<SearchResultDto[]>>(searchRoute, {
      cookie: u.cookie,
      query: { q: "refraction" },
    });
    expect(all.body.data).toHaveLength(2);
    const byExam = await call<Data<SearchResultDto[]>>(searchRoute, {
      cookie: u.cookie,
      query: { q: "refraction", examId: exam.id },
    });
    expect(byExam.body.data.map((r) => r.documentKind)).toEqual(["NOTES"]);
    const byKind = await call<Data<SearchResultDto[]>>(searchRoute, {
      cookie: u.cookie,
      query: { q: "refraction", kind: "PAST_PAPER" },
    });
    expect(byKind.body.data[0]!.headingPath).toBe("QUESTION 1");
    const foreign = await call<Data<SearchResultDto[]>>(searchRoute, {
      cookie: other.cookie,
      query: { q: "refraction" },
    });
    expect(foreign.body.data).toEqual([]);
  });

  it("finds non-space-delimited scripts via the substring fallback", async () => {
    const u = await createTestUser("cjk");
    await uploadFile(u.cookie, "jp.txt", enc("熱力学\n\nエネルギーは保存される。エントロピーは増大する。"));
    await processQueue();
    const res = await call<Data<SearchResultDto[]>>(searchRoute, {
      cookie: u.cookie,
      query: { q: "エントロピー" },
    });
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0]!.matchType).toBe("substring");
    expect(res.body.data[0]!.snippet).toContain("⟦エントロピー⟧");
  });

  it("detects duplicates by content hash (even with a different filename)", async () => {
    const u = await createTestUser("dupdoc");
    const first = await uploadFile(u.cookie, "a.md", enc("# Same\n\nIdentical content."));
    const dup = await uploadFile(u.cookie, "b.md", enc("# Same\n\nIdentical content."));
    expect(dup.status).toBe(409);
    expect(dup.body.error?.code).toBe("DUPLICATE");
    expect(dup.body.error?.details?.documentId).toBe(first.body.data.id);
    expect(await getDb().document.count({ where: { userId: u.id } })).toBe(1);
  });

  it("rejects oversized, empty, spoofed and unsupported uploads without storing anything", async () => {
    const u = await createTestUser("reject");
    process.env.UPLOAD_MAX_BYTES = "2048";
    resetEnvCache();
    expect((await uploadFile(u.cookie, "big.txt", enc("x".repeat(5000)))).status).toBe(413);
    expect((await uploadFile(u.cookie, "empty.txt", new Uint8Array())).status).toBe(400);
    expect((await uploadFile(u.cookie, "fake.pdf", enc("not a pdf"))).status).toBe(415);
    expect((await uploadFile(u.cookie, "image.png", enc("png"))).status).toBe(415);
    expect(await getDb().document.count({ where: { userId: u.id } })).toBe(0);
  });

  it.each([
    ["encrypted.pdf", encryptedPdf, "ENCRYPTED", "PDF_ENCRYPTED"],
    ["scan.pdf", () => scannedPdf(2), "NEEDS_OCR", "PDF_SCANNED"],
    ["corrupt.pdf", corruptPdf, "FAILED", "PDF_CORRUPT"],
  ] as const)("ends %s in an explicit %s state with no chunks", async (name, make, status, code) => {
    const u = await createTestUser("bad");
    const up = await uploadFile(u.cookie, name, make());
    expect(up.status).toBe(201);
    await processQueue();
    const doc = await docStatus(up.body.data.id);
    expect(doc).toMatchObject({ status, errorCode: code, chunkCount: 0 });
    expect(doc.errorMessage).toBeTruthy();
    const job = await getDb().agentJob.findFirstOrThrow({ where: { userId: u.id } });
    expect(job.status).toBe("SUCCEEDED"); // processing finished with a determined outcome
  });

  it("does not create a document row when storage fails during upload", async () => {
    const u = await createTestUser("storefail");
    const failing: StoragePort = {
      driver: "failing",
      put: async () => {
        throw new StorageError("disk full", "unavailable");
      },
      get: async () => new Uint8Array(),
      delete: async () => {},
      exists: async () => false,
      healthCheck: async () => {},
    };
    setStorageForTesting(failing);
    const res = await uploadFile(u.cookie, "a.txt", enc("hello world"));
    expect(res.status).toBe(503);
    expect(res.body.error?.code).toBe("SERVICE_UNAVAILABLE");
    expect(await getDb().document.count({ where: { userId: u.id } })).toBe(0);
  });

  it("retries processing after a transient storage outage, then succeeds", async () => {
    const u = await createTestUser("outage");
    const up = await uploadFile(u.cookie, "a.md", enc("# Waves\n\nWaves carry energy."));
    const real = getStorage();
    let calls = 0;
    setStorageForTesting({
      ...Object.create(Object.getPrototypeOf(real)),
      driver: "flaky",
      put: real.put.bind(real),
      delete: real.delete.bind(real),
      exists: real.exists.bind(real),
      healthCheck: real.healthCheck.bind(real),
      get: async (key: string) => {
        calls++;
        if (calls === 1) throw new StorageError("timeout", "unavailable");
        return real.get(key);
      },
    } as StoragePort);
    const first = await processQueue();
    expect(first.outcomes.RETRY_SCHEDULED).toBe(1);
    expect((await docStatus(up.body.data.id)).status).toBe("PROCESSING");
    await getDb().agentJob.updateMany({ where: { userId: u.id }, data: { runAfter: new Date() } }); // skip backoff
    await processQueue();
    expect((await docStatus(up.body.data.id)).status).toBe("READY");
    const job = await getDb().agentJob.findFirstOrThrow({
      where: { userId: u.id },
      include: { steps: true },
    });
    expect(job).toMatchObject({ status: "SUCCEEDED", attempts: 2 });
    // "prepare" succeeded on attempt 1 and was not re-run on attempt 2.
    expect(job.steps.filter((s) => s.name === "prepare")).toHaveLength(1);
  });

  it("cancels processing when the document is deleted mid-run and writes no chunks", async () => {
    const u = await createTestUser("delmid");
    const up = await uploadFile(u.cookie, "a.md", enc("# T\n\nText to index."));
    const real = getStorage();
    setStorageForTesting({
      driver: "deleting",
      put: real.put.bind(real),
      delete: real.delete.bind(real),
      exists: real.exists.bind(real),
      healthCheck: real.healthCheck.bind(real),
      get: async (key: string) => {
        const bytes = await real.get(key);
        await getDb().document.delete({ where: { id: up.body.data.id } }); // user deletes while extracting
        return bytes;
      },
    });
    const result = await processQueue();
    expect(result.outcomes.CANCELLED).toBe(1);
    expect(await getDb().documentChunk.count({ where: { documentId: up.body.data.id } })).toBe(0);
  });

  it("deleting a queued document cancels its job, removes chunks and the stored file", async () => {
    const u = await createTestUser("deldoc");
    const up = await uploadFile(u.cookie, "a.md", enc("# T\n\nSome text."));
    const key = (await docStatus(up.body.data.id)).storageKey;
    expect(await getStorage().exists(key)).toBe(true);
    expect(
      (await call(deleteDocRoute, { method: "DELETE", cookie: u.cookie, params: { id: up.body.data.id } }))
        .status,
    ).toBe(204);
    expect(await getStorage().exists(key)).toBe(false);
    const job = await getDb().agentJob.findFirstOrThrow({ where: { userId: u.id } });
    expect(job).toMatchObject({ status: "CANCELLED", errorCode: "DOCUMENT_DELETED" });
  });

  it("reprocesses outdated documents, atomically replacing chunks", async () => {
    const u = await createTestUser("reproc");
    const up = await uploadFile(
      u.cookie,
      "a.md",
      enc("# Optics\n\nLenses focus light.\n\n# Sound\n\nSound needs a medium."),
    );
    await processQueue();
    const before = await getDb().documentChunk.findMany({
      where: { documentId: up.body.data.id },
      select: { id: true },
    });
    await getDb().document.update({ where: { id: up.body.data.id }, data: { parserVersion: "2020.1" } });
    const outdated = await call<Data<DocumentDto>>(getDocRoute, {
      cookie: u.cookie,
      params: { id: up.body.data.id },
    });
    expect(outdated.body.data.outdated).toBe(true);

    const re = await call<Data<DocumentDto>>(reprocessRoute, {
      method: "POST",
      cookie: u.cookie,
      params: { id: up.body.data.id },
    });
    expect(re.status).toBe(202);
    // Idempotent while pending.
    const again = await call<Data<DocumentDto>>(reprocessRoute, {
      method: "POST",
      cookie: u.cookie,
      params: { id: up.body.data.id },
    });
    expect(again.body.data.latestJob?.id).toBe(re.body.data.latestJob?.id);
    await processQueue();
    const after = await getDb().documentChunk.findMany({
      where: { documentId: up.body.data.id },
      select: { id: true },
    });
    expect(after).toHaveLength(before.length);
    expect(after.map((c) => c.id)).not.toEqual(before.map((c) => c.id));
    expect((await docStatus(up.body.data.id)).parserVersion).not.toBe("2020.1");
  });

  it("serves the original file as an attachment, PDFs inline only when requested and sandboxed", async () => {
    const u = await createTestUser("file");
    const md = await uploadFile(u.cookie, "notes.md", enc("# A\n\nB"));
    const pdf = await uploadFile(u.cookie, "guide.pdf", studyGuidePdf());
    const mdRes = await fileRoute(
      new Request(`http://localhost:3000/api/documents/${md.body.data.id}/file?inline=1`, {
        headers: { cookie: u.cookie },
      }),
      {
        params: Promise.resolve({ id: md.body.data.id }),
      },
    );
    expect(mdRes.headers.get("content-disposition")).toMatch(/^attachment/);
    const pdfRes = await fileRoute(
      new Request(`http://localhost:3000/api/documents/${pdf.body.data.id}/file?inline=1`, {
        headers: { cookie: u.cookie },
      }),
      {
        params: Promise.resolve({ id: pdf.body.data.id }),
      },
    );
    expect(pdfRes.headers.get("content-disposition")).toMatch(/^inline/);
    expect(pdfRes.headers.get("content-security-policy")).toMatch(/sandbox/);
    expect(new Uint8Array(await pdfRes.arrayBuffer()).length).toBe(studyGuidePdf().length);
    const other = await createTestUser("thief");
    const stolen = await fileRoute(
      new Request(`http://localhost:3000/api/documents/${pdf.body.data.id}/file`, {
        headers: { cookie: other.cookie },
      }),
      {
        params: Promise.resolve({ id: pdf.body.data.id }),
      },
    );
    expect(stolen.status).toBe(404);
  });

  it("storage keys never derive from user-supplied filenames", async () => {
    const u = await createTestUser("keys");
    const up = await uploadFile(u.cookie, "../../../etc/passwd.txt", enc("root:x:0:0"));
    expect(up.status).toBe(201);
    const doc = await docStatus(up.body.data.id);
    expect(doc.originalFilename).toBe("passwd.txt");
    expect(doc.storageKey).toBe(`${u.id}/${doc.id}`);
    expect(getStorage()).toBeInstanceOf(LocalStorage);
  });
});
