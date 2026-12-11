import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { AI_CONSENT_VERSION } from "@/contracts/ai";
import { resetEnvCache } from "@/server/config/env";
import { getDb } from "@/server/db/client";
import { grantConsent } from "@/server/modules/ai/service";
import { ask, retrieveForQuestion } from "@/server/modules/assistant/service";
import { processQueue, uploadFile } from "../helpers/documents";
import { createTestExam, createTestUser, type TestUser } from "../helpers/factories";
import { belowThreshold, loadDataset, ratio, writeReport, type EvalReport } from "./report";

/**
 * Retrieval + grounded-answer evals over a fixed corpus. With the mock provider (CI) this measures
 * the deterministic parts of the pipeline: retrieval ranking, refusal when the corpus does not
 * cover a question, and citation integrity (every citation maps to a real chunk of the user's
 * documents with a verified quote). `npm run test:ai:live` covers the live model separately.
 */

interface QaCase {
  q: string;
  expect: { doc: string; heading: string } | null;
}

// The evals issue many AI requests in a row; quotas are tested elsewhere.
process.env.AI_USER_MAX_REQUESTS_PER_MINUTE = "10000";
process.env.AI_USER_MAX_REQUESTS_PER_DAY = "100000";
process.env.AI_PROJECT_MAX_REQUESTS_PER_MINUTE = "10000";
process.env.AI_PROJECT_MAX_REQUESTS_PER_DAY = "100000";
resetEnvCache();

const K = 6;
const { cases } = loadDataset<{ cases: QaCase[] }>("qa.json");
const corpusDir = path.join("tests", "evals", "datasets", "corpus");

let user: TestUser;
let examId: string;
const docIdBySlug = new Map<string, string>();

beforeAll(async () => {
  user = await createTestUser("eval-qa");
  examId = (await createTestExam(user.id, { name: "Eval corpus" })).id;
  for (const file of readdirSync(corpusDir).sort()) {
    const r = await uploadFile(user.cookie, file, readFileSync(path.join(corpusDir, file)), {
      examId,
      kind: "NOTES",
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    docIdBySlug.set(file.replace(/\.md$/, ""), r.body.data.id);
  }
  await processQueue();
  await grantConsent(getDb(), user.id);
  expect(AI_CONSENT_VERSION).toBeTruthy();
});

const matches = (c: { documentId: string; headingPath: string }, e: { doc: string; heading: string }) =>
  c.documentId === docIdBySlug.get(e.doc) && c.headingPath.split(" > ").at(-1) === e.heading;

describe("grounded Q&A evals", () => {
  it("meets the retrieval and grounding thresholds", async () => {
    const answerable = cases.filter((c) => c.expect);
    const unanswerable = cases.filter((c) => !c.expect);
    const failures: EvalReport["failures"] = [];
    let hit1 = 0;
    let hitK = 0;
    let rr = 0;
    let groundedRight = 0;
    let refusals = 0;
    let citations = 0;
    let citationsVerified = 0;
    let citationsOwned = 0;

    const owned = new Set(docIdBySlug.values());
    for (const c of answerable) {
      const e = c.expect!;
      const chunks = await retrieveForQuestion(getDb(), user.id, { question: c.q, examId });
      const rank = chunks.findIndex((x) => matches(x, e));
      if (rank === 0) hit1++;
      if (rank >= 0 && rank < K) {
        hitK++;
        rr += 1 / (rank + 1);
      } else failures.push({ case: c.q, reason: `expected passage not in top ${K}` });

      const a = await ask(getDb(), user.id, { question: c.q, examId });
      if (a.grounding === "grounded" && a.citations.some((x) => matches(x, e))) groundedRight++;
      else failures.push({ case: c.q, reason: `answer not grounded in ${e.doc} › ${e.heading}` });
      for (const x of a.citations) {
        citations++;
        if (x.quoteVerified) citationsVerified++;
        if (owned.has(x.documentId)) citationsOwned++;
      }
    }
    for (const c of unanswerable) {
      const a = await ask(getDb(), user.id, { question: c.q, examId });
      if (a.grounding === "insufficient_context" && a.citations.length === 0) refusals++;
      else failures.push({ case: c.q, reason: "answered a question the corpus does not cover" });
    }

    const report: EvalReport = {
      suite: "grounded-qa",
      provider: process.env.AI_PROVIDER ?? "mock",
      cases: cases.length,
      metrics: [
        { name: "retrieval hit@1", value: ratio(hit1, answerable.length), threshold: 0.8 },
        { name: `retrieval recall@${K}`, value: ratio(hitK, answerable.length), threshold: 0.95 },
        { name: "retrieval MRR", value: ratio(rr, answerable.length), threshold: 0.85 },
        {
          name: "answers grounded correctly",
          value: ratio(groundedRight, answerable.length),
          threshold: 0.8,
        },
        { name: "out-of-scope refusals", value: ratio(refusals, unanswerable.length), threshold: 1 },
        { name: "citation quotes verified", value: ratio(citationsVerified, citations), threshold: 1 },
        { name: "citations from own documents", value: ratio(citationsOwned, citations), threshold: 1 },
      ],
      failures,
    };
    writeReport(report);
    expect(belowThreshold(report)).toEqual([]);
  });

  it("never retrieves another user's documents", async () => {
    const other = await createTestUser("eval-qa-other");
    const chunks = await retrieveForQuestion(getDb(), other.id, { question: "What does entropy measure?" });
    expect(chunks).toEqual([]);
  });
});
