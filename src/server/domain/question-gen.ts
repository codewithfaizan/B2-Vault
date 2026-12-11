/**
 * Deterministic question generation (the no-AI fallback). Pure: the same input and seed always
 * produce the same questions.
 *
 *  - SHORT: explain a topic; model answer from the best matching excerpt; 2-criterion rubric.
 *  - MCQ:   "Which topic does this statement belong to?" using a sentence from the topic's excerpt;
 *           distractors are other topics' titles (needs at least 4 topics).
 *  - LONG:  discuss a topic covering its sub-topics / objectives; 3-criterion rubric.
 */
import type { RubricCriterion } from "./mastery";

export type QuestionType = "MCQ" | "SHORT" | "LONG";

export interface GenTopic {
  id: string;
  title: string;
  description: string;
  objectives: string[];
  childTitles: string[];
}

export interface GenSource {
  chunkId: string;
  topicId: string;
  text: string;
}

export interface GeneratedQuestion {
  type: QuestionType;
  topicId: string;
  prompt: string;
  options: string[];
  correctOptionIndex: number | null;
  modelAnswer: string;
  rubric: RubricCriterion[];
  maxPoints: number;
  sourceChunkIds: string[];
}

/** Small deterministic PRNG (mulberry32) seeded from a string. */
export function seededRandom(seed: string): () => number {
  let h = 1779033703 ^ seed.length;
  for (let i = 0; i < seed.length; i++) {
    h = Math.imul(h ^ seed.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function sentences(text: string): string[] {
  const seg = new Intl.Segmenter("en", { granularity: "sentence" });
  return [...seg.segment(text.replace(/\s+/g, " "))]
    .map((s) => s.segment.trim())
    .filter((s) => s.length >= 30 && s.length <= 300 && /\p{L}/u.test(s));
}

function firstChars(text: string, max: number): string {
  const out: string[] = [];
  let len = 0;
  for (const s of sentences(text)) {
    if (len + s.length > max) break;
    out.push(s);
    len += s.length + 1;
  }
  return out.length ? out.join(" ") : text.replace(/\s+/g, " ").trim().slice(0, max);
}

function mcqFor(
  topic: GenTopic,
  others: GenTopic[],
  source: GenSource | undefined,
  rnd: () => number,
): GeneratedQuestion | null {
  if (!source || others.length < 3) return null;
  const titleWords = topic.title
    .toLowerCase()
    .split(/\s+/)
    .filter((w) => w.length > 3);
  // Prefer a sentence that does not give the answer away by naming the topic.
  const candidates = sentences(source.text).filter(
    (s) => !titleWords.some((w) => s.toLowerCase().includes(w)),
  );
  const statement = candidates[0] ?? null;
  if (!statement) return null;
  const distractors = [...others]
    .map((o) => ({ o, r: rnd() }))
    .sort((a, b) => a.r - b.r)
    .slice(0, 3)
    .map((x) => x.o.title);
  const options = [topic.title, ...distractors];
  // Deterministic shuffle.
  for (let i = options.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [options[i], options[j]] = [options[j]!, options[i]!];
  }
  return {
    type: "MCQ",
    topicId: topic.id,
    prompt: `Which topic does this statement belong to?\n\n"${statement}"`,
    options,
    correctOptionIndex: options.indexOf(topic.title),
    modelAnswer: `It comes from your material on ${topic.title}.`,
    rubric: [],
    maxPoints: 1,
    sourceChunkIds: [source.chunkId],
  };
}

function shortFor(topic: GenTopic, source: GenSource | undefined): GeneratedQuestion {
  const reference = source
    ? firstChars(source.text, 600)
    : topic.description || `Key ideas of ${topic.title}.`;
  return {
    type: "SHORT",
    topicId: topic.id,
    prompt: `Explain ${topic.title} in your own words. Include the key idea and one example.`,
    options: [],
    correctOptionIndex: null,
    modelAnswer: reference,
    rubric: [
      { id: "c1", description: `States the central idea of ${topic.title} correctly`, points: 2 },
      { id: "c2", description: "Uses correct terminology and gives a relevant example", points: 1 },
    ],
    maxPoints: 3,
    sourceChunkIds: source ? [source.chunkId] : [],
  };
}

function longFor(topic: GenTopic, source: GenSource | undefined): GeneratedQuestion {
  const points = (topic.childTitles.length ? topic.childTitles : topic.objectives).slice(0, 4);
  const cover = points.length ? ` Cover: ${points.join(", ")}.` : "";
  return {
    type: "LONG",
    topicId: topic.id,
    prompt: `Discuss ${topic.title}.${cover}`,
    options: [],
    correctOptionIndex: null,
    modelAnswer: source
      ? firstChars(source.text, 1200)
      : topic.description || `A structured account of ${topic.title}.`,
    rubric: [
      { id: "c1", description: "Accurate explanation of the core concepts", points: 2 },
      {
        id: "c2",
        description: points.length ? `Covers ${points.join(", ")}` : "Covers the main aspects of the topic",
        points: 2,
      },
      { id: "c3", description: "Clear structure with examples or applications", points: 1 },
    ],
    maxPoints: 5,
    sourceChunkIds: source ? [source.chunkId] : [],
  };
}

/**
 * Generates `count` questions cycling through `topics` (already in priority order) and the
 * requested types. Topics without material still get SHORT/LONG questions; MCQs need material.
 */
export function generateQuestions(input: {
  topics: GenTopic[];
  allTopics: GenTopic[];
  sources: GenSource[];
  count: number;
  types: QuestionType[];
  seed: string;
}): GeneratedQuestion[] {
  const rnd = seededRandom(input.seed);
  const out: GeneratedQuestion[] = [];
  if (!input.topics.length || !input.types.length) return out;
  const sourceFor = new Map<string, GenSource[]>();
  for (const s of input.sources) sourceFor.set(s.topicId, [...(sourceFor.get(s.topicId) ?? []), s]);
  const seen = new Set<string>();
  for (let i = 0; out.length < input.count && i < input.count * 4; i++) {
    const topic = input.topics[i % input.topics.length]!;
    const type = input.types[i % input.types.length]!;
    const srcs = sourceFor.get(topic.id) ?? [];
    const source = srcs[Math.floor(i / input.topics.length) % Math.max(1, srcs.length)];
    const others = input.allTopics.filter((t) => t.id !== topic.id);
    const q =
      type === "MCQ"
        ? (mcqFor(topic, others, source, rnd) ?? shortFor(topic, source))
        : type === "LONG"
          ? longFor(topic, source)
          : shortFor(topic, source);
    const key = `${q.type}:${q.topicId}:${q.prompt}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(q);
  }
  return out;
}
