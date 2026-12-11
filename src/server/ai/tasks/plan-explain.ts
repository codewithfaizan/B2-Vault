import { z } from "zod";
import type { AiTask } from "../types";
import { createFence, fenceContent, UNTRUSTED_POLICY } from "../untrusted";

export const planExplainInput = z.object({
  examName: z.string().max(200),
  daysLeft: z.number().int(),
  feasibility: z.enum(["FEASIBLE", "TIGHT", "INFEASIBLE"]),
  summary: z.string().max(1000),
  warnings: z.array(z.string().max(300)).max(10),
  topics: z
    .array(
      z.object({
        ref: z.string().regex(/^T\d{1,3}$/),
        title: z.string().max(200),
        subject: z.string().max(120),
        masteryPercent: z.number().int().min(0).max(100),
        plannedMinutes: z.number().int().min(0),
        scheduled: z.boolean(),
      }),
    )
    .max(80),
});
export type PlanExplainInput = z.infer<typeof planExplainInput>;

export const planExplainOutput = z.object({
  overview: z.string().min(1).max(1500),
  focus: z.array(z.object({ topic: z.string().max(5), advice: z.string().min(1).max(400) })).max(8),
});
export type PlanExplainOutput = z.infer<typeof planExplainOutput>;

/**
 * Explains a deterministic plan in plain language. Advisory only: it cannot change dates, durations,
 * ordering or any data — its output is stored as text next to the plan version.
 */
export const planExplainTask: AiTask<PlanExplainInput, PlanExplainOutput> = {
  operation: "plan.explain",
  promptVersion: "plan.explain@2026-12-05",
  input: planExplainInput,
  output: planExplainOutput,
  personalData: true,
  maxOutputTokens: 1200,
  temperature: 0.3,
  cacheTtlSeconds: 24 * 3600,
  system: [
    "You are a study coach. Explain a study plan that a deterministic scheduler already produced.",
    "Do not change or invent dates, durations, topics or rules. Refer to topics only by the refs provided (T1, T2, …).",
    "Give a short overview of the strategy and the feasibility, then up to 8 focused, practical tips for specific topics.",
    "Respond with JSON matching the requested schema.",
    UNTRUSTED_POLICY,
  ].join("\n"),
  buildPrompt(input) {
    const lines = input.topics.map(
      (t) =>
        `${t.ref} | ${t.subject} > ${t.title} | mastery ${t.masteryPercent}% | ${t.plannedMinutes} min planned${t.scheduled ? "" : " | NOT SCHEDULED"}`,
    );
    // Exam and topic names are user-written text, so they are fenced as data.
    const fence = createFence();
    return [
      `Days until the exam: ${input.daysLeft}`,
      `Feasibility: ${input.feasibility}`,
      `Planner summary: ${input.summary}`,
      input.warnings.length ? `Warnings: ${input.warnings.join(" | ")}` : "",
      fenceContent(fence, "exam name", input.examName),
      fenceContent(fence, "topics (ref | subject > title | mastery | planned minutes)", lines.join("\n")),
    ]
      .filter(Boolean)
      .join("\n");
  },
  mock(input) {
    const weakest = [...input.topics].sort((a, b) => a.masteryPercent - b.masteryPercent).slice(0, 3);
    return {
      overview: `This plan covers ${input.topics.length} topics before ${input.examName}. It is ${input.feasibility.toLowerCase()}: prerequisites come first, weaker and heavier topics get more time, and the final days are kept for revision.`,
      focus: weakest.map((t) => ({
        topic: t.ref,
        advice: `Mastery is ${t.masteryPercent}%. Start with worked examples, then test yourself.`,
      })),
    };
  },
  validate(output, input) {
    const refs = new Set(input.topics.map((t) => t.ref));
    return output.focus.filter((f) => !refs.has(f.topic)).map((f) => `unknown topic ref ${f.topic}`);
  },
};
