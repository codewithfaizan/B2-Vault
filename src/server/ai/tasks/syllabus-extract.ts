import { z } from "zod";
import { normalizeTitle } from "@/server/domain/text";
import type { AiTask } from "../types";
import { createFence, fenceContent, UNTRUSTED_POLICY } from "../untrusted";

export const syllabusExtractInput = z.object({
  documentTitle: z.string().max(300),
  text: z.string().min(1).max(60_000),
});
export type SyllabusExtractInput = z.infer<typeof syllabusExtractInput>;

const topic = z.object({
  title: z.string().trim().min(2).max(200),
  description: z.string().max(500).default(""),
  estimatedMinutes: z.number().int().min(10).max(1200).optional(),
  difficulty: z.number().int().min(1).max(5).optional(),
});

export const syllabusExtractOutput = z.object({
  subjects: z
    .array(
      z.object({
        name: z.string().trim().min(2).max(120),
        topics: z
          .array(topic.extend({ subtopics: z.array(topic).max(40).default([]) }))
          .min(1)
          .max(100),
      }),
    )
    .min(1)
    .max(20),
});
export type SyllabusExtractOutput = z.infer<typeof syllabusExtractOutput>;

const words = (s: string) =>
  normalizeTitle(s)
    .split(" ")
    .filter((w) => w.length >= 4);

/**
 * AI-assisted syllabus extraction (user-initiated preview). The output is a draft only: it is
 * validated, checked for grounding in the source text, shown for review, and written only on import.
 */
export const syllabusExtractTask: AiTask<SyllabusExtractInput, SyllabusExtractOutput> = {
  operation: "syllabus.extract",
  promptVersion: "syllabus.extract@2026-12-05",
  input: syllabusExtractInput,
  output: syllabusExtractOutput,
  personalData: true,
  maxOutputTokens: 4096,
  temperature: 0.1,
  cacheTtlSeconds: 3600,
  system: [
    "You extract the structure of an exam syllabus from the provided document.",
    "Return subjects, their topics and optional sub-topics, using the document's own wording. Only include items that appear in the document; never invent topics.",
    "Estimate study minutes (10–1200) and difficulty (1–5) only when the document gives a clear basis; otherwise omit them.",
    "Respond with JSON matching the requested schema.",
    UNTRUSTED_POLICY,
  ].join("\n"),
  buildPrompt(input) {
    return `Document: ${input.documentTitle}\n\n${fenceContent(createFence(), "syllabus document", input.text)}`;
  },
  mock(input) {
    // Deterministic stand-in: list-like lines become topics of one subject.
    const lines = input.text
      .split("\n")
      .map((l) => l.replace(/^\s*(?:[-*•]|\d+(?:\.\d+)*[.)]?|#+)\s*/, "").trim())
      .filter((l) => l.length >= 3 && l.length <= 200);
    const titles = [...new Set(lines)].slice(0, 20);
    return {
      subjects: [
        {
          name: input.documentTitle.slice(0, 120) || "Syllabus",
          topics: (titles.length ? titles : ["Overview"]).map((t) => ({
            title: t,
            description: "",
            subtopics: [],
          })),
        },
      ],
    };
  },
  validate(output, input) {
    const problems: string[] = [];
    const total = output.subjects.reduce(
      (a, s) => a + s.topics.length + s.topics.reduce((b, t) => b + t.subtopics.length, 0),
      0,
    );
    if (total > 600) problems.push("too many topics");
    // Grounding check: most extracted titles must share a significant word with the source.
    const source = new Set(words(input.text));
    const titles = output.subjects.flatMap((s) =>
      s.topics.flatMap((t) => [t.title, ...t.subtopics.map((x) => x.title)]),
    );
    const grounded = titles.filter((t) => {
      const w = words(t);
      return w.length === 0 || w.some((x) => source.has(x));
    }).length;
    if (titles.length && grounded / titles.length < 0.6)
      problems.push("most topics do not appear in the document");
    return problems;
  },
};
