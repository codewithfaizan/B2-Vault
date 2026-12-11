import { z } from "zod";
import type { AiTask } from "../types";
import { createFence, fenceContent, UNTRUSTED_POLICY } from "../untrusted";

export const summaryWeeklyInput = z.object({
  examName: z.string().max(200),
  daysRemaining: z.number().int().min(0),
  studyMinutes7d: z.number().int().min(0),
  tasksDone: z.number().int().min(0),
  tasksTotal: z.number().int().min(0),
  overdue: z.number().int().min(0),
  masteryPercent: z.number().int().min(0).max(100),
  weakTopics: z
    .array(z.object({ title: z.string().max(200), masteryPercent: z.number().int().min(0).max(100) }))
    .max(10),
  upcoming: z.array(z.string().max(200)).max(15),
});
export type SummaryWeeklyInput = z.infer<typeof summaryWeeklyInput>;

export const summaryWeeklyOutput = z.object({
  headline: z.string().min(1).max(200),
  highlights: z.array(z.string().min(1).max(300)).max(5),
  nextSteps: z.array(z.string().min(1).max(300)).min(1).max(5),
});
export type SummaryWeeklyOutput = z.infer<typeof summaryWeeklyOutput>;

/** Encouraging, factual weekly summary from computed statistics only (no documents are sent). */
export const summaryWeeklyTask: AiTask<SummaryWeeklyInput, SummaryWeeklyOutput> = {
  operation: "summary.weekly",
  promptVersion: "summary.weekly@2026-12-05",
  input: summaryWeeklyInput,
  output: summaryWeeklyOutput,
  personalData: true,
  maxOutputTokens: 800,
  temperature: 0.4,
  cacheTtlSeconds: 6 * 3600,
  system: [
    "You write a short weekly study summary for a learner preparing for an exam.",
    "Use only the statistics provided. Do not invent numbers, topics or dates. Be specific, encouraging and practical.",
    "Return a one-line headline, up to 5 highlights and 1–5 concrete next steps. Respond with JSON matching the requested schema.",
    UNTRUSTED_POLICY,
  ].join("\n"),
  buildPrompt(input) {
    const fence = createFence();
    return [
      `Days until the exam: ${input.daysRemaining}. Study minutes in the last 7 days: ${input.studyMinutes7d}.`,
      `Plan tasks done: ${input.tasksDone} of ${input.tasksTotal}; overdue: ${input.overdue}. Average mastery: ${input.masteryPercent}%.`,
      fenceContent(fence, "exam name", input.examName),
      fenceContent(
        fence,
        "weak topics",
        input.weakTopics.map((t) => `${t.title} (${t.masteryPercent}%)`).join("\n") || "(none)",
      ),
      fenceContent(fence, "upcoming tasks", input.upcoming.join("\n") || "(none)"),
    ].join("\n\n");
  },
  mock(input) {
    return {
      headline: `${input.daysRemaining} days to go — ${input.masteryPercent}% average mastery`,
      highlights: [`You studied ${input.studyMinutes7d} minutes this week.`],
      nextSteps: input.weakTopics.length
        ? input.weakTopics.slice(0, 3).map((t) => `Practise ${t.title}.`)
        : ["Keep following your plan."],
    };
  },
};
