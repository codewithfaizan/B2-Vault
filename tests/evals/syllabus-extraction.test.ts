import { describe, expect, it } from "vitest";
import { extractMarkdown } from "@/server/documents/extract-markdown";
import { blocksToSyllabus } from "@/server/domain/syllabus-extract";
import { normalizeTitle } from "@/server/domain/text";
import { belowThreshold, loadDataset, ratio, writeReport, type EvalReport } from "./report";

/**
 * Deterministic syllabus extraction evals: topic precision/recall and subject accuracy against
 * hand-labelled syllabi. "*" in a case means "any single subject" (documents without headings).
 */

interface SyllabusCase {
  name: string;
  markdown: string;
  expect: Record<string, string[]>;
}

const { cases } = loadDataset<{ cases: SyllabusCase[] }>("syllabus.json");

describe("syllabus extraction evals", () => {
  it("meets the precision/recall thresholds", () => {
    let tp = 0;
    let fp = 0;
    let fn = 0;
    let subjectsRight = 0;
    let subjectsTotal = 0;
    const failures: EvalReport["failures"] = [];

    for (const c of cases) {
      const draft = blocksToSyllabus(extractMarkdown(c.markdown).blocks, c.name);
      const got = new Map(
        draft.subjects.map((s) => [
          normalizeTitle(s.name),
          new Set(
            s.topics.flatMap((t) => [t.title, ...t.children.map((ch) => ch.title)]).map(normalizeTitle),
          ),
        ]),
      );
      for (const [subject, topics] of Object.entries(c.expect)) {
        subjectsTotal++;
        const actual =
          subject === "*"
            ? got.size === 1
              ? [...got.values()][0]
              : undefined
            : got.get(normalizeTitle(subject));
        if (!actual) {
          fn += topics.length;
          failures.push({ case: c.name, reason: `subject "${subject}" not found` });
          continue;
        }
        subjectsRight++;
        const want = new Set(topics.map(normalizeTitle));
        for (const t of want) {
          if (actual.has(t)) tp++;
          else {
            fn++;
            failures.push({ case: c.name, reason: `missing topic "${t}" in ${subject}` });
          }
        }
        for (const t of actual)
          if (!want.has(t)) {
            fp++;
            failures.push({ case: c.name, reason: `unexpected topic "${t}" in ${subject}` });
          }
      }
    }

    const report: EvalReport = {
      suite: "syllabus-extraction",
      provider: "deterministic",
      cases: cases.length,
      metrics: [
        { name: "subject accuracy", value: ratio(subjectsRight, subjectsTotal), threshold: 1 },
        { name: "topic precision", value: ratio(tp, tp + fp), threshold: 0.9 },
        { name: "topic recall", value: ratio(tp, tp + fn), threshold: 0.9 },
      ],
      failures,
    };
    writeReport(report);
    expect(belowThreshold(report)).toEqual([]);
  });
});
