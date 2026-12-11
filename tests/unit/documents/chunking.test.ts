import { describe, expect, it } from "vitest";
import type { Block } from "@/server/domain/documents/blocks";
import { chunkBlocks, splitLongText } from "@/server/domain/documents/chunking";

const h = (level: number, text: string, page: number | null = null): Block => ({
  kind: "heading",
  level,
  text,
  page,
});
const p = (text: string, page: number | null = null): Block => ({ kind: "paragraph", text, page });

describe("chunkBlocks", () => {
  it("never mixes sections and records heading paths", () => {
    const chunks = chunkBlocks([
      h(1, "Thermo"),
      h(2, "First law"),
      p("Energy is conserved."),
      h(2, "Entropy"),
      p("Disorder grows."),
    ]);
    expect(chunks.map((c) => c.headingPath)).toEqual(["Thermo > First law", "Thermo > Entropy"]);
    expect(chunks.map((c) => c.ordinal)).toEqual([0, 1]);
  });

  it("pops the heading stack correctly when a higher-level heading appears", () => {
    const chunks = chunkBlocks([h(1, "A"), h(2, "A.1"), p("x".repeat(300)), h(1, "B"), p("y".repeat(300))]);
    expect(chunks.map((c) => c.headingPath)).toEqual(["A > A.1", "B"]);
  });

  it("tracks page spans across paragraphs", () => {
    const chunks = chunkBlocks([h(1, "Ch", 1), p("a".repeat(400), 1), p("b".repeat(400), 2)], {
      maxChars: 1500,
    });
    expect(chunks).toHaveLength(1);
    expect(chunks[0]).toMatchObject({ pageStart: 1, pageEnd: 2 });
  });

  it("respects maxChars and splits oversized paragraphs at sentence boundaries", () => {
    const sentence = "This is a sentence about thermodynamics and energy. ";
    const chunks = chunkBlocks([p(sentence.repeat(100))], { maxChars: 500, minChars: 50 });
    expect(chunks.length).toBeGreaterThan(5);
    for (const c of chunks) expect(c.charCount).toBeLessThanOrEqual(600);
    expect(chunks[0]!.text.endsWith(".")).toBe(true);
  });

  it("merges a tiny trailing piece into the previous chunk of the same section", () => {
    const chunks = chunkBlocks([p("a".repeat(900)), p("b".repeat(900)), p("tail")], {
      maxChars: 1000,
      minChars: 100,
    });
    expect(chunks).toHaveLength(2);
    expect(chunks[1]!.text.endsWith("tail")).toBe(true);
  });

  it("is deterministic", () => {
    const blocks = [h(1, "X"), p("Some text. ".repeat(200))];
    expect(chunkBlocks(blocks)).toEqual(chunkBlocks(blocks));
  });
});

describe("splitLongText", () => {
  it("hard-splits a single very long sentence on whitespace", () => {
    const pieces = splitLongText("word ".repeat(1000).trim(), 200);
    expect(pieces.every((s) => s.length <= 200)).toBe(true);
    expect(pieces.join(" ").split(" ")).toHaveLength(1000);
  });

  it("handles text without spaces (e.g. CJK)", () => {
    const pieces = splitLongText("熱".repeat(1000), 300);
    expect(pieces.every((s) => s.length <= 300)).toBe(true);
    expect(pieces.join("")).toHaveLength(1000);
  });
});

describe("chunkBlocks: headings without body text", () => {
  const h = (level: number, text: string) => ({ kind: "heading" as const, level, text, page: 1 });
  const p = (text: string) => ({ kind: "paragraph" as const, text, page: 1 });

  it("indexes empty leaf headings, grouped under their parent section", () => {
    const chunks = chunkBlocks([
      h(1, "Physics"),
      h(2, "Mechanics"),
      p("Motion and forces."),
      h(2, "Thermodynamics"),
      h(3, "Heat transfer"),
      h(3, "Entropy"),
      h(2, "Optics"),
    ]);
    expect(chunks.map((c) => [c.headingPath, c.text])).toEqual([
      ["Physics > Mechanics", "Motion and forces."],
      ["Physics > Thermodynamics", "Heat transfer\nEntropy"],
      ["Physics", "Optics"],
    ]);
    chunks.forEach((c, i) => expect(c.ordinal).toBe(i));
  });

  it("indexes a document that is a single heading", () => {
    expect(chunkBlocks([h(1, "Only a heading")]).map((c) => c.text)).toEqual(["Only a heading"]);
  });
});
