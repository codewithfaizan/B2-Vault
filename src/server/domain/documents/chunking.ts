import type { Block, Chunk } from "./blocks";

export interface ChunkOptions {
  maxChars?: number;
  minChars?: number;
}

const segmenter = new Intl.Segmenter(undefined, { granularity: "sentence" });

/** Splits text at sentence boundaries (language-aware); hard-splits sentences that are still too long. */
export function splitLongText(text: string, maxChars: number): string[] {
  const sentences = [...segmenter.segment(text)].map((s) => s.segment);
  const pieces: string[] = [];
  let current = "";
  const push = () => {
    if (current.trim()) pieces.push(current.trim());
    current = "";
  };
  for (const s of sentences) {
    if (s.length > maxChars) {
      push();
      for (let i = 0; i < s.length;) {
        let end = Math.min(i + maxChars, s.length);
        if (end < s.length) {
          const space = s.lastIndexOf(" ", end);
          if (space > i + maxChars * 0.5) end = space;
        }
        pieces.push(s.slice(i, end).trim());
        i = end;
      }
      continue;
    }
    if (current.length + s.length > maxChars) push();
    current += s;
  }
  push();
  return pieces.filter(Boolean);
}

/**
 * Packs blocks into retrieval chunks that never cross a section boundary, preserve the
 * heading path and page span, and stay within maxChars. Deterministic for identical input.
 */
export function chunkBlocks(blocks: Block[], opts: ChunkOptions = {}): Chunk[] {
  const maxChars = opts.maxChars ?? 1500;
  const minChars = opts.minChars ?? 250;
  const headings: Array<{ level: number; text: string }> = [];
  const chunks: Chunk[] = [];

  let parts: string[] = [];
  let pageStart: number | null = null;
  let pageEnd: number | null = null;
  let size = 0;

  const path = () => headings.map((h) => h.text).join(" > ");
  let currentPath = "";

  const flush = () => {
    const text = parts.join("\n\n").trim();
    if (text) {
      const prev = chunks[chunks.length - 1];
      // Merge a too-small trailing piece into the previous chunk of the same section.
      if (
        prev &&
        text.length < minChars &&
        prev.headingPath === currentPath &&
        prev.charCount + text.length + 2 <= maxChars * 1.2
      ) {
        prev.text = `${prev.text}\n\n${text}`;
        prev.charCount = prev.text.length;
        prev.pageEnd = maxPage(prev.pageEnd, pageEnd);
        prev.pageStart ??= pageStart;
      } else {
        chunks.push({
          ordinal: chunks.length,
          text,
          headingPath: currentPath,
          pageStart,
          pageEnd,
          charCount: text.length,
        });
      }
    }
    parts = [];
    size = 0;
    pageStart = null;
    pageEnd = null;
  };

  // Leaf headings with no body text (common in syllabi and outlines) would otherwise never be
  // searchable. Consecutive empty leaves under the same parent become one chunk listing their titles.
  let sectionHasText = false;
  let currentPage: number | null = null;
  let empty: {
    parentPath: string;
    titles: string[];
    pageStart: number | null;
    pageEnd: number | null;
  } | null = null;
  const flushEmpty = () => {
    if (!empty) return;
    const text = empty.titles.join("\n").slice(0, maxChars);
    chunks.push({
      ordinal: chunks.length,
      text,
      headingPath: empty.parentPath,
      pageStart: empty.pageStart,
      pageEnd: empty.pageEnd,
      charCount: text.length,
    });
    empty = null;
  };
  const closeSection = (nextLevel: number | null) => {
    const last = headings[headings.length - 1];
    const isEmptyLeaf = last && !sectionHasText && (nextLevel === null || nextLevel <= last.level);
    if (!isEmptyLeaf) return flushEmpty();
    const parentPath = headings
      .slice(0, -1)
      .map((h) => h.text)
      .join(" > ");
    if (
      empty &&
      (empty.parentPath !== parentPath || empty.titles.join("\n").length + last.text.length + 1 > maxChars)
    ) {
      flushEmpty();
    }
    empty ??= { parentPath, titles: [], pageStart: currentPage, pageEnd: currentPage };
    empty.titles.push(last.text);
    empty.pageEnd = maxPage(empty.pageEnd, currentPage);
  };

  for (const block of blocks) {
    if (block.kind === "heading") {
      flush();
      closeSection(block.level);
      while (headings.length && headings[headings.length - 1]!.level >= block.level) headings.pop();
      headings.push({ level: block.level, text: block.text });
      currentPath = path();
      sectionHasText = false;
      currentPage = block.page;
      continue;
    }
    flushEmpty();
    sectionHasText = true;
    const pieces = block.text.length > maxChars ? splitLongText(block.text, maxChars) : [block.text];
    for (const piece of pieces) {
      if (size > 0 && size + piece.length + 2 > maxChars) flush();
      parts.push(piece);
      size += piece.length + 2;
      pageStart ??= block.page;
      pageEnd = maxPage(pageEnd, block.page);
    }
  }
  flush();
  closeSection(null);
  flushEmpty();
  return chunks.map((c, i) => ({ ...c, ordinal: i }));
}

function maxPage(a: number | null, b: number | null): number | null {
  if (a === null) return b;
  if (b === null) return a;
  return Math.max(a, b);
}
