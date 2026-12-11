import { z } from "zod";
import type { AiTask } from "../types";
import { createFence, fenceContent, UNTRUSTED_POLICY } from "../untrusted";

export const assessmentGenerateInput = z.object({
  count: z.number().int().min(1).max(20),
  types: z
    .array(z.enum(["MCQ", "SHORT", "LONG"]))
    .min(1)
    .max(3),
  topics: z
    .array(
      z.object({
        ref: z.string().regex(/^T\d{1,2}$/),
        title: z.string().max(200),
        description: z.string().max(500),
      }),
    )
    .min(1)
    .max(20),
  sources: z
    .array(z.object({ ref: z.string().regex(/^S\d{1,2}$/), topic: z.string(), text: z.string().max(2500) }))
    .max(30),
});
export type AssessmentGenerateInput = z.infer<typeof assessmentGenerateInput>;

const criterion = z.object({
  id: z.string().min(1).max(10),
  description: z.string().min(1).max(300),
  points: z.number().min(0.5).max(10),
});

export const assessmentGenerateOutput = z.object({
  questions: z
    .array(
      z.object({
        type: z.enum(["MCQ", "SHORT", "LONG"]),
        topic: z.string().max(4),
        prompt: z.string().min(5).max(2000),
        options: z.array(z.string().min(1).max(300)).max(6).default([]),
        correctOptionIndex: z.number().int().min(0).max(5).nullable().default(null),
        modelAnswer: z.string().max(3000).default(""),
        rubric: z.array(criterion).max(6).default([]),
        sources: z.array(z.string().max(4)).max(5).default([]),
      }),
    )
    .min(1)
    .max(20),
});
export type AssessmentGenerateOutput = z.infer<typeof assessmentGenerateOutput>;

export const assessmentGenerateTask: AiTask<AssessmentGenerateInput, AssessmentGenerateOutput> = {
  operation: "assessment.generate",
  promptVersion: "assessment.generate@2026-12-05",
  input: assessmentGenerateInput,
  output: assessmentGenerateOutput,
  personalData: true,
  maxOutputTokens: 4096,
  temperature: 0.4,
  system: [
    "You write exam practice questions grounded in the learner's own study material.",
    "Use only facts found in the source excerpts. Each question names one topic ref (T1…) and the source refs (S1…) it is based on.",
    "MCQ: exactly 4 distinct options and the index of the single correct one. SHORT/LONG: a model answer and a rubric of 1–4 criteria with points.",
    "Match the requested number and types of questions. Respond with JSON matching the requested schema.",
    UNTRUSTED_POLICY,
  ].join("\n"),
  buildPrompt(input) {
    const fence = createFence();
    return [
      `Write ${input.count} questions. Types to use (cycle through them): ${input.types.join(", ")}.`,
      fenceContent(
        fence,
        "topics",
        input.topics
          .map((t) => `${t.ref}: ${t.title}${t.description ? ` — ${t.description}` : ""}`)
          .join("\n"),
      ),
      ...input.sources.map((s) => fenceContent(fence, `${s.ref} (topic ${s.topic})`, s.text)),
    ].join("\n\n");
  },
  mock(input) {
    return {
      questions: Array.from({ length: input.count }, (_, i) => {
        const t = input.topics[i % input.topics.length]!;
        const type = input.types[i % input.types.length]!;
        const src = input.sources
          .filter((s) => s.topic === t.ref)
          .map((s) => s.ref)
          .slice(0, 1);
        return type === "MCQ"
          ? {
              type,
              topic: t.ref,
              prompt: `(${i + 1}) Which statement about ${t.title} is correct?`,
              options: [
                `${t.title} is covered in your notes`,
                "An unrelated claim",
                "Another unrelated claim",
                "None of these",
              ],
              correctOptionIndex: 0,
              modelAnswer: "",
              rubric: [],
              sources: src,
            }
          : {
              type,
              topic: t.ref,
              prompt: `(${i + 1}) Explain the key ideas of ${t.title}.`,
              options: [],
              correctOptionIndex: null,
              modelAnswer: `A clear explanation of ${t.title} with an example.`,
              rubric: [
                { id: "c1", description: "Correct central idea", points: 2 },
                { id: "c2", description: "Relevant example", points: 1 },
              ],
              sources: src,
            };
      }),
    };
  },
  validate(output, input) {
    const topics = new Set(input.topics.map((t) => t.ref));
    const sources = new Set(input.sources.map((s) => s.ref));
    const problems: string[] = [];
    output.questions.forEach((q, i) => {
      if (!topics.has(q.topic)) problems.push(`question ${i + 1}: unknown topic ${q.topic}`);
      for (const s of q.sources) if (!sources.has(s)) problems.push(`question ${i + 1}: unknown source ${s}`);
      if (!input.types.includes(q.type)) problems.push(`question ${i + 1}: type ${q.type} was not requested`);
      if (q.type === "MCQ") {
        if (q.options.length !== 4 || new Set(q.options.map((o) => o.trim().toLowerCase())).size !== 4) {
          problems.push(`question ${i + 1}: MCQ needs 4 distinct options`);
        }
        if (q.correctOptionIndex === null || q.correctOptionIndex >= q.options.length) {
          problems.push(`question ${i + 1}: invalid correct option`);
        }
      } else if (q.rubric.length === 0 || new Set(q.rubric.map((c) => c.id)).size !== q.rubric.length) {
        problems.push(`question ${i + 1}: rubric missing or has duplicate ids`);
      }
    });
    return problems;
  },
};
