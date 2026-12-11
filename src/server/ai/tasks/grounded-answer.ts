import { z } from "zod";
import type { AiTask } from "../types";
import { createFence, fenceContent, UNTRUSTED_POLICY } from "../untrusted";

const source = z.object({
  ref: z.string().regex(/^S\d{1,2}$/),
  documentTitle: z.string(),
  headingPath: z.string(),
  pages: z.string(),
  text: z.string(),
});

export const groundedAnswerInput = z.object({
  question: z.string().min(1).max(1000),
  sources: z.array(source).min(1).max(12),
  /** Earlier turns of a chat thread, for resolving follow-up questions only (never a source of facts). */
  history: z
    .array(z.object({ role: z.enum(["user", "assistant"]), text: z.string().max(1500) }))
    .max(6)
    .optional(),
});
export type GroundedAnswerInput = z.infer<typeof groundedAnswerInput>;

export const groundedAnswerOutput = z.object({
  grounding: z.enum(["grounded", "insufficient_context"]),
  answer: z.string().min(1).max(4000),
  citations: z.array(z.object({ source: z.string().max(4), quote: z.string().max(400) })).max(8),
});
export type GroundedAnswerOutput = z.infer<typeof groundedAnswerOutput>;

export function normalizeForMatch(s: string): string {
  return s.toLowerCase().replace(/\s+/g, " ").trim();
}

function firstWords(text: string, n: number): string {
  return text.split(/\s+/).filter(Boolean).slice(0, n).join(" ");
}

/** Answers a question strictly from the learner's own document excerpts, with verifiable citations. */
export const groundedAnswerTask: AiTask<GroundedAnswerInput, GroundedAnswerOutput> = {
  operation: "qa.grounded_answer",
  promptVersion: "qa.grounded_answer@2026-12-05",
  input: groundedAnswerInput,
  output: groundedAnswerOutput,
  personalData: true,
  maxOutputTokens: 1500,
  temperature: 0.2,
  system: [
    "You are a study assistant. Answer the learner's question using ONLY the numbered source excerpts provided.",
    "Cite every claim: each citation names a source ref (for example S1) and a short verbatim quote (at most 25 words) copied exactly from that source.",
    'If the sources do not contain the answer, set grounding to "insufficient_context", say briefly what is missing, and return no citations. Do not use outside knowledge.',
    "A conversation history may be provided only to understand follow-up questions; it is not a source of facts and must not be cited.",
    "Be concise and clear. Respond with JSON matching the requested schema.",
    UNTRUSTED_POLICY,
  ].join("\n"),
  buildPrompt(input) {
    const fence = createFence();
    const blocks = input.sources.map((s) =>
      fenceContent(
        fence,
        `${s.ref} | ${s.documentTitle} | ${s.headingPath || "(no heading)"} | pages ${s.pages}`,
        s.text,
      ),
    );
    const history = input.history?.length
      ? fenceContent(
          fence,
          "conversation so far (context only, not a source)",
          input.history.map((h) => `${h.role === "user" ? "Learner" : "Assistant"}: ${h.text}`).join("\n"),
        ) + "\n\n"
      : "";
    return `${history}Question: ${input.question}\n\nSources:\n${blocks.join("\n\n")}`;
  },
  mock(input) {
    const s = input.sources[0]!;
    const quote = firstWords(s.text, 12);
    return {
      grounding: "grounded",
      answer: `Based on your documents (${s.documentTitle}): ${quote}…`,
      citations: [{ source: s.ref, quote }],
    };
  },
  validate(output, input) {
    const refs = new Set(input.sources.map((s) => s.ref));
    const problems: string[] = [];
    for (const c of output.citations)
      if (!refs.has(c.source)) problems.push(`citation references unknown source ${c.source}`);
    if (output.grounding === "grounded" && output.citations.length === 0)
      problems.push("grounded answer has no citations");
    return problems;
  },
};
