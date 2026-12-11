/**
 * Deterministic syllabus extraction from document blocks (pure). Produces a draft for the user to
 * review — nothing is written until they import it.
 *
 * Structure rules:
 *  - A lone top-level heading at the start (the document title) is skipped.
 *  - The shallowest remaining heading level becomes subjects; the next level topics; deeper levels
 *    sub-topics (max depth 2 below a subject).
 *  - Bulleted / numbered list lines become topics under the nearest heading (or sub-topics when
 *    indented, numbered "1.2", or under a topic heading).
 *  - Without headings, list lines become topics of a single subject.
 *  - Weights like "(20%)" at the end of a subject or topic name are captured.
 */
import type { Block } from "./documents/blocks";
import { normalizeTitle } from "./text";

export interface DraftTopic {
  title: string;
  description: string;
  officialWeight: number | null;
  children: DraftTopic[];
}
export interface DraftSubject {
  name: string;
  officialWeight: number | null;
  topics: DraftTopic[];
}
export interface SyllabusDraft {
  subjects: DraftSubject[];
  warnings: string[];
}

export const DRAFT_LIMITS = {
  subjects: 30,
  topicsPerSubject: 150,
  childrenPerTopic: 60,
  totalTopics: 600,
} as const;

const LIST_ITEM =
  /^(\s*)(?:[-*•▪◦‣–]|\(?(\d{1,3}(?:\.\d{1,3}){0,3})[.)]?|\(?[a-z][.)]|\(?[ivx]{1,4}[.)])\s+(.+)$/i;
const WEIGHT = /\s*[([]?\s*(\d{1,3}(?:\.\d+)?)\s*%\s*[)\]]?\s*$/;
const NUM_PREFIX =
  /^(?:(?:unit|chapter|module|section|part|topic)\s+[\dIVXLC]+\s*[:.)-]?\s*|\d{1,3}(?:\.\d{1,3}){0,3}[.)]?\s+)/i;

export function cleanTitle(raw: string): { title: string; weight: number | null } {
  let t = raw.replace(/\s+/g, " ").trim();
  let weight: number | null = null;
  const w = WEIGHT.exec(t);
  if (w && Number(w[1]) <= 100) {
    weight = Number(w[1]);
    t = t.slice(0, w.index).trim();
  }
  const stripped = t.replace(NUM_PREFIX, "").trim();
  if (stripped.length >= 2) t = stripped;
  t = t.replace(/[:;,.\s]+$/, "").trim();
  return { title: t.slice(0, 200), weight };
}

const usable = (t: string) => t.length >= 2 && /\p{L}/u.test(t);

function newTopic(raw: string): DraftTopic | null {
  const { title, weight } = cleanTitle(raw);
  return usable(title) ? { title, description: "", officialWeight: weight, children: [] } : null;
}

function pushUnique<T extends { title?: string; name?: string }>(list: T[], item: T, limit: number): boolean {
  const key = normalizeTitle(item.title ?? item.name ?? "");
  if (list.some((x) => normalizeTitle(x.title ?? x.name ?? "") === key) || list.length >= limit) return false;
  list.push(item);
  return true;
}

export function blocksToSyllabus(blocks: Block[], documentTitle = "General"): SyllabusDraft {
  const warnings: string[] = [];
  const headings = blocks.filter((b): b is Extract<Block, { kind: "heading" }> => b.kind === "heading");
  let skipIndex = -1;
  let titleText: string | null = null;
  if (headings.length > 1) {
    const minLevel = Math.min(...headings.map((h) => h.level));
    const atMin = headings.filter((h) => h.level === minLevel);
    const firstHeadingIdx = blocks.findIndex((b) => b.kind === "heading");
    if (
      atMin.length === 1 &&
      blocks[firstHeadingIdx] === atMin[0] &&
      headings.some((h) => h.level > minLevel)
    ) {
      skipIndex = firstHeadingIdx;
      titleText = atMin[0]!.text;
    }
  }
  const levels = [
    ...new Set(headings.filter((_, i) => blocks.indexOf(headings[i]!) !== skipIndex).map((h) => h.level)),
  ].sort((a, b) => a - b);
  const subjectLevel = levels[0];
  const topicLevel = levels[1];

  const subjects: DraftSubject[] = [];
  let subject: DraftSubject | null = null;
  let topic: DraftTopic | null = null; // current topic heading (list items become its children)
  let lastListTopic: DraftTopic | null = null; // last list-derived topic (indented items nest under it)
  let total = 0;

  const ensureSubject = (): DraftSubject => {
    if (!subject) {
      subject = {
        name: cleanTitle(titleText ?? documentTitle).title || "General",
        officialWeight: null,
        topics: [],
      };
      subjects.push(subject);
    }
    return subject;
  };
  const addTopic = (s: DraftSubject, t: DraftTopic): DraftTopic | null => {
    if (total >= DRAFT_LIMITS.totalTopics) return null;
    if (!pushUnique(s.topics, t, DRAFT_LIMITS.topicsPerSubject)) return null;
    total++;
    return t;
  };
  const addChild = (parent: DraftTopic, t: DraftTopic): DraftTopic | null => {
    if (total >= DRAFT_LIMITS.totalTopics) return null;
    if (!pushUnique(parent.children, t, DRAFT_LIMITS.childrenPerTopic)) return null;
    total++;
    return t;
  };

  blocks.forEach((b, i) => {
    if (i === skipIndex) return;
    if (b.kind === "heading") {
      if (subjectLevel === undefined || b.level < subjectLevel) return;
      if (b.level === subjectLevel) {
        const { title, weight } = cleanTitle(b.text);
        if (!usable(title)) return;
        if (subjects.length >= DRAFT_LIMITS.subjects) {
          if (!warnings.includes("too_many_subjects")) warnings.push("too_many_subjects");
          return;
        }
        subject = subjects.find((s) => normalizeTitle(s.name) === normalizeTitle(title)) ?? null;
        if (!subject) {
          subject = { name: title, officialWeight: weight, topics: [] };
          subjects.push(subject);
        }
        topic = null;
        lastListTopic = null;
        return;
      }
      const t = newTopic(b.text);
      if (!t) return;
      if (b.level === topicLevel || !topic) {
        topic = addTopic(ensureSubject(), t) ?? topic;
      } else {
        addChild(topic, t);
      }
      lastListTopic = null;
      return;
    }
    // Paragraph: list lines become topics/sub-topics; other text describes the current topic.
    for (const line of b.text.split("\n")) {
      const m = LIST_ITEM.exec(line);
      if (!m) {
        const target = topic ?? lastListTopic;
        const text = line.trim();
        if (target && text && target.description.length < 300) {
          target.description = `${target.description} ${text}`.trim().slice(0, 300);
        }
        continue;
      }
      const indent = m[1]!.replace(/\t/g, "  ").length;
      const numberDepth = m[2] ? m[2].split(".").length : 1;
      const item = newTopic(m[3]!);
      if (!item) continue;
      if (topic) {
        addChild(topic, item);
      } else if ((indent >= 2 || numberDepth >= 2) && lastListTopic) {
        addChild(lastListTopic, item);
      } else {
        lastListTopic = addTopic(ensureSubject(), item) ?? lastListTopic;
      }
    }
  });

  // Subjects without topics: if nothing has topics, the subject headings were really topics.
  if (subjects.length && subjects.every((s) => s.topics.length === 0)) {
    const only: DraftSubject = {
      name: cleanTitle(titleText ?? documentTitle).title || "General",
      officialWeight: null,
      topics: [],
    };
    for (const s of subjects) {
      pushUnique(
        only.topics,
        { title: s.name, description: "", officialWeight: s.officialWeight, children: [] },
        DRAFT_LIMITS.topicsPerSubject,
      );
    }
    subjects.splice(0, subjects.length, only);
  } else {
    for (const s of subjects) {
      if (s.topics.length === 0)
        s.topics.push({ title: s.name, description: "", officialWeight: null, children: [] });
    }
  }

  if (total >= DRAFT_LIMITS.totalTopics) warnings.push("topic_limit_reached");
  if (subjects.length === 0) warnings.push("no_structure_found");
  return { subjects, warnings };
}

/** Counts topics (including sub-topics) in a draft. */
export function countDraftTopics(d: {
  subjects: Array<{ topics: Array<{ children?: unknown[] }> }>;
}): number {
  return d.subjects.reduce((a, s) => a + s.topics.reduce((b, t) => b + 1 + (t.children?.length ?? 0), 0), 0);
}
