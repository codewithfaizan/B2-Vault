import "server-only";
import type { AskInput, AskResultDto, CitationDto } from "@/contracts/ai";
import { requireAiConsent, requireAiEnabled, runAiTask } from "@/server/ai/gateway";
import { groundedAnswerTask, normalizeForMatch } from "@/server/ai/tasks/grounded-answer";
import { getEnv } from "@/server/config/env";
import type { Db } from "@/server/db/client";
import type { Logger } from "@/server/observability/logger";
import { retrieveContext } from "@/server/modules/retrieval/service";

const MAX_SOURCES = 6;
const MAX_CHARS_PER_SOURCE = 2_500;

export const NO_MATERIAL_ANSWER =
  "I couldn't find anything about this in your documents. Try different keywords or upload material that covers it.";

function pages(start: number | null, end: number | null): string {
  if (start === null) return "n/a";
  return end !== null && end !== start ? `${start}-${end}` : String(start);
}

export type RetrievedChunk = Awaited<ReturnType<typeof retrieveContext>>[number];

export interface GroundedAnswerArgs {
  question: string;
  /** Retrieval query (defaults to the question; chat adds the previous question for follow-ups). */
  retrievalQuery?: string;
  examId?: string | null;
  documentId?: string;
  history?: Array<{ role: "user" | "assistant"; text: string }>;
}

/** Retrieval only (no AI): the passages a grounded answer would be based on. */
export async function retrieveForQuestion(
  db: Db,
  userId: string,
  args: GroundedAnswerArgs,
): Promise<RetrievedChunk[]> {
  return retrieveContext(
    db,
    userId,
    args.retrievalQuery ?? args.question,
    { examId: args.examId ?? undefined, documentId: args.documentId },
    MAX_SOURCES,
  );
}

/** Maps retrieved chunks to citations without quotes (used when AI is unavailable). */
export function passagesAsCitations(chunks: RetrievedChunk[]): CitationDto[] {
  return chunks.map((c) => ({
    chunkId: c.id,
    documentId: c.documentId,
    documentTitle: c.documentTitle,
    headingPath: c.headingPath,
    pageStart: c.pageStart,
    pageEnd: c.pageEnd,
    quote: c.text.replace(/\s+/g, " ").trim().slice(0, 240),
    quoteVerified: true,
  }));
}

/**
 * Grounded answer over the learner's own documents. Retrieval is local (PostgreSQL full-text
 * search); only the question, optional recent turns and the top excerpts are sent to the AI.
 * Citations are mapped back to real chunks and quotes are verified against the excerpt text.
 * Callers must have checked that AI is enabled and consented.
 */
export async function groundedAnswer(
  db: Db,
  userId: string,
  args: GroundedAnswerArgs,
  chunks: RetrievedChunk[],
  opts: { signal?: AbortSignal; log?: Logger } = {},
): Promise<
  Omit<AskResultDto, "provider" | "model"> & {
    provider: AskResultDto["provider"] | null;
    model: string | null;
  }
> {
  if (chunks.length === 0) {
    // Nothing relevant in the learner's documents: answer honestly without spending quota.
    return {
      answer: NO_MATERIAL_ANSWER,
      grounding: "insufficient_context",
      citations: [],
      aiRequestId: null,
      provider: null,
      model: null,
    };
  }
  const sources = chunks.map((c, i) => ({
    ref: `S${i + 1}`,
    documentTitle: c.documentTitle,
    headingPath: c.headingPath,
    pages: pages(c.pageStart, c.pageEnd),
    text: c.text.slice(0, MAX_CHARS_PER_SOURCE),
  }));
  const r = await runAiTask(
    groundedAnswerTask,
    { question: args.question, sources, ...(args.history?.length ? { history: args.history } : {}) },
    { db, userId, signal: opts.signal, log: opts.log },
  );

  const byRef = new Map(sources.map((s, i) => [s.ref, { source: s, chunk: chunks[i]! }]));
  const seen = new Set<string>();
  const citations: CitationDto[] = [];
  for (const c of r.output.citations) {
    const hit = byRef.get(c.source);
    if (!hit) continue; // validated by the task; defensive
    const key = `${c.source}:${c.quote}`;
    if (seen.has(key)) continue;
    seen.add(key);
    citations.push({
      chunkId: hit.chunk.id,
      documentId: hit.chunk.documentId,
      documentTitle: hit.chunk.documentTitle,
      headingPath: hit.chunk.headingPath,
      pageStart: hit.chunk.pageStart,
      pageEnd: hit.chunk.pageEnd,
      quote: c.quote,
      quoteVerified:
        c.quote.trim().length > 0 && normalizeForMatch(hit.source.text).includes(normalizeForMatch(c.quote)),
    });
  }
  return {
    answer: r.output.answer,
    grounding: r.output.grounding,
    citations: r.output.grounding === "grounded" ? citations : [],
    aiRequestId: r.aiRequestId,
    provider: r.provider,
    model: r.model,
  };
}

/** One-shot grounded Q&A (user-initiated). */
export async function ask(
  db: Db,
  userId: string,
  input: AskInput,
  opts: { signal?: AbortSignal; log?: Logger } = {},
): Promise<AskResultDto> {
  const provider = requireAiEnabled(getEnv());
  await requireAiConsent(db, userId); // fail fast and consistently, even when nothing would be sent
  const args = { question: input.question, examId: input.examId, documentId: input.documentId };
  const chunks = await retrieveForQuestion(db, userId, args);
  const r = await groundedAnswer(db, userId, args, chunks, opts);
  return { ...r, provider: r.provider ?? provider.name, model: r.model ?? provider.model };
}
