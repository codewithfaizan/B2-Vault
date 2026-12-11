/** Normalised, format-independent document structure produced by every extractor. */
export type Block =
  | { kind: "heading"; level: number; text: string; page: number | null }
  | { kind: "paragraph"; text: string; page: number | null };

export interface Chunk {
  ordinal: number;
  text: string;
  headingPath: string;
  pageStart: number | null;
  pageEnd: number | null;
  charCount: number;
}

const NUMBERED_HEADING =
  /^(?:(?:chapter|unit|section|module|part|lesson|topic)\s+[\dIVXLC]+[.:)]?|\d+(?:\.\d+){0,4}[.)]?\s+\S|[IVXLC]+[.)]\s+\S|[A-Z][.)]\s+[A-Z])/i;

/** Depth implied by a numbered heading ("2.3.1 Foo" → 3), or undefined. */
export function numberedHeadingDepth(line: string): number | undefined {
  const m = /^(\d+(?:\.\d+){0,4})[.)]?\s+\S/.exec(line.trim());
  if (m) return m[1]!.split(".").length;
  if (/^(chapter|unit|part|module)\b/i.test(line.trim())) return 1;
  if (/^(section|lesson|topic)\b/i.test(line.trim())) return 2;
  return undefined;
}

export function looksLikeHeadingText(line: string): boolean {
  const t = line.trim();
  if (t.length < 2 || t.length > 120) return false;
  if (!/\p{L}/u.test(t)) return false;
  if (/[.,;:]$/.test(t) && !/^(chapter|unit|section|part|module)\b/i.test(t)) return false;
  return true;
}

/** Plain-text heading heuristic: numbered/keyword headings or short ALL-CAPS lines. */
export function isPlainTextHeading(line: string, nextLine: string | undefined): boolean {
  const t = line.trim();
  if (!looksLikeHeadingText(t)) return false;
  if (t.split(/\s+/).length > 14) return false;
  if (NUMBERED_HEADING.test(t)) return true;
  const letters = t.replace(/[^\p{L}]/gu, "");
  const isUpper =
    letters.length >= 3 && letters === letters.toLocaleUpperCase() && letters !== letters.toLocaleLowerCase();
  if (isUpper) return true;
  return nextLine !== undefined && /^\s*(=+|-+)\s*$/.test(nextLine) && nextLine.trim().length >= 3;
}

export interface FontLine {
  text: string;
  fontSize: number;
  bold: boolean;
  page: number;
  /** Vertical gap to the previous line on the same page (in points), or Infinity at page start. */
  gapBefore: number;
}

/**
 * Turns PDF lines (with font sizes) into blocks. Headings: noticeably larger than the
 * dominant body size, or bold + numbered; short; not ending in punctuation.
 * Heading levels are assigned by ranking distinct heading sizes.
 */
export function linesToBlocks(lines: FontLine[]): Block[] {
  if (lines.length === 0) return [];
  const sizeWeights = new Map<number, number>();
  for (const l of lines) {
    const s = Math.round(l.fontSize * 2) / 2;
    sizeWeights.set(s, (sizeWeights.get(s) ?? 0) + l.text.length);
  }
  const bodySize = [...sizeWeights.entries()].sort((a, b) => b[1] - a[1])[0]![0];

  const isHeading = (l: FontLine) =>
    looksLikeHeadingText(l.text) &&
    l.text.split(/\s+/).length <= 16 &&
    (l.fontSize >= bodySize * 1.15 || (l.bold && NUMBERED_HEADING.test(l.text.trim())));

  const headingSizes = [...new Set(lines.filter(isHeading).map((l) => Math.round(l.fontSize * 2) / 2))].sort(
    (a, b) => b - a,
  );
  const levelFor = (l: FontLine) => {
    const depth = numberedHeadingDepth(l.text);
    if (depth) return Math.min(depth, 4);
    const idx = headingSizes.indexOf(Math.round(l.fontSize * 2) / 2);
    return Math.min((idx === -1 ? headingSizes.length : idx) + 1, 4);
  };

  const blocks: Block[] = [];
  let para: string[] = [];
  let paraPage: number | null = null;
  const flush = () => {
    const text = para
      .join(" ")
      .replace(/\s+/g, " ")
      .replace(/(\p{L})- (\p{Ll})/gu, "$1$2")
      .trim();
    if (text) blocks.push({ kind: "paragraph", text, page: paraPage });
    para = [];
    paraPage = null;
  };

  for (const l of lines) {
    if (isHeading(l)) {
      flush();
      blocks.push({ kind: "heading", level: levelFor(l), text: l.text.trim(), page: l.page });
      continue;
    }
    const newParagraph = paraPage !== null && (l.page !== paraPage || l.gapBefore > l.fontSize * 1.6);
    if (newParagraph) flush();
    if (paraPage === null) paraPage = l.page;
    para.push(l.text.trim());
  }
  flush();
  return blocks;
}

/** Drops running headers/footers and bare page numbers that repeat across pages. */
export function removeRepeatedLines(lines: FontLine[], pageCount: number): FontLine[] {
  const pageNumber = /^(page\s*)?\d{1,4}(\s*(of|\/)\s*\d{1,4})?$/i;
  if (pageCount < 3) return lines.filter((l) => !pageNumber.test(l.text.trim()));
  // Body size = font size carrying the most characters. Running headers/footers are usually smaller,
  // and often embed the page number ("Guide - page 3"), so for small lines digits are normalised.
  const weights = new Map<number, number>();
  for (const l of lines) weights.set(l.fontSize, (weights.get(l.fontSize) ?? 0) + l.text.length);
  const bodySize = [...weights.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 0;
  const keyOf = (l: FontLine) => {
    const t = l.text.trim().toLowerCase();
    return l.fontSize < bodySize ? t.replace(/\d+/g, "#") : t;
  };
  const pagesByText = new Map<string, Set<number>>();
  for (const l of lines) {
    const key = keyOf(l);
    if (key.length > 80) continue;
    const set = pagesByText.get(key) ?? new Set<number>();
    set.add(l.page);
    pagesByText.set(key, set);
  }
  const threshold = Math.max(3, Math.ceil(pageCount * 0.6));
  return lines.filter((l) => {
    if (pageNumber.test(l.text.trim())) return false;
    return (pagesByText.get(keyOf(l))?.size ?? 0) < threshold;
  });
}
