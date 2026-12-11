import { z } from "zod";
import type { AiTask } from "../types";
import { createFence, fenceContent, UNTRUSTED_POLICY } from "../untrusted";

export const notesTopicInput = z.object({
  topic: z.string().min(1).max(200),
  sources: z
    .array(
      z.object({
        ref: z.string().regex(/^S\d{1,2}$/),
        title: z.string().max(300),
        text: z.string().max(2500),
      }),
    )
    .min(1)
    .max(8),
});
export type NotesTopicInput = z.infer<typeof notesTopicInput>;

export const notesTopicOutput = z.object({
  summary: z.string().min(1).max(1000),
  sections: z
    .array(
      z.object({
        heading: z.string().min(1).max(120),
        points: z
          .array(
            z.object({ text: z.string().min(1).max(500), sources: z.array(z.string().max(4)).min(1).max(4) }),
          )
          .min(1)
          .max(10),
      }),
    )
    .min(1)
    .max(8),
});
export type NotesTopicOutput = z.infer<typeof notesTopicOutput>;

/** Study notes for one topic, every point grounded in (and citing) the learner's own excerpts. */
export const notesTopicTask: AiTask<NotesTopicInput, NotesTopicOutput> = {
  operation: "notes.topic",
  promptVersion: "notes.topic@2026-12-05",
  input: notesTopicInput,
  output: notesTopicOutput,
  personalData: true,
  maxOutputTokens: 2500,
  temperature: 0.2,
  cacheTtlSeconds: 24 * 3600,
  system: [
    "You write concise revision notes for one exam topic using ONLY the numbered source excerpts.",
    "Every point must cite the source refs (S1…) it comes from. Do not use outside knowledge; omit anything the sources do not support.",
    "Organise the notes into short sections with clear headings. Respond with JSON matching the requested schema.",
    UNTRUSTED_POLICY,
  ].join("\n"),
  buildPrompt(input) {
    const fence = createFence();
    return [
      fenceContent(fence, "topic", input.topic),
      ...input.sources.map((s) => fenceContent(fence, `${s.ref} | ${s.title}`, s.text)),
    ].join("\n\n");
  },
  mock(input) {
    return {
      summary: `Key points about ${input.topic} from your material.`,
      sections: [
        {
          heading: "Key ideas",
          points: input.sources
            .slice(0, 3)
            .map((s) => ({ text: s.text.split(/(?<=\.)\s/)[0]!.slice(0, 300), sources: [s.ref] })),
        },
      ],
    };
  },
  validate(output, input) {
    const refs = new Set(input.sources.map((s) => s.ref));
    const bad = output.sections.flatMap((s) =>
      s.points.flatMap((p) => p.sources.filter((r) => !refs.has(r))),
    );
    return bad.length ? [`unknown source refs: ${[...new Set(bad)].join(", ")}`] : [];
  },
};
