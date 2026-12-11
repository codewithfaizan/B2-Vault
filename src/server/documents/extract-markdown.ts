import { parse as parseYaml } from "yaml";
import type { Block } from "@/server/domain/documents/blocks";
import type { Extraction } from "./types";

const FENCE = /^\s*(```|~~~)/;
const ATX = /^(#{1,6})\s+(.+?)\s*#*\s*$/;
const WIKILINK = /\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|([^\]]+))?\]\]/g;

export interface FrontMatter {
  data: Record<string, unknown>;
  body: string;
  /** Raw YAML text (for round-tripping in Obsidian sync). */
  raw: string | null;
}

/** Splits YAML front matter from Markdown. Invalid YAML is ignored (treated as body-less metadata). */
export function splitFrontMatter(markdown: string): FrontMatter {
  const text = markdown.replace(/^﻿/, "");
  const m = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text);
  if (!m) return { data: {}, body: text, raw: null };
  let data: Record<string, unknown> = {};
  try {
    const parsed: unknown = parseYaml(m[1]!, { maxAliasCount: 50 });
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed))
      data = parsed as Record<string, unknown>;
  } catch {
    /* invalid YAML: keep the body, drop the metadata */
  }
  return { data, body: text.slice(m[0].length), raw: m[1]! };
}

export function extractWikilinks(markdown: string): string[] {
  const out = new Set<string>();
  for (const m of markdown.matchAll(WIKILINK)) out.add(m[1]!.trim());
  return [...out];
}

/** Inline Markdown → plain text suitable for search and citation display. */
export function stripInlineMarkdown(s: string): string {
  return s
    .replace(WIKILINK, (_, target: string, alias?: string) => (alias ?? target).trim())
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/<[^>]+>/g, "")
    .replace(/`([^`]+)`/g, "$1");
}

function metaValue(v: unknown): string | number | boolean | string[] | undefined {
  if (typeof v === "string") return v.slice(0, 300);
  if (typeof v === "number" || typeof v === "boolean") return v;
  if (Array.isArray(v))
    return v
      .filter((x) => typeof x === "string" || typeof x === "number")
      .slice(0, 50)
      .map(String);
  if (v instanceof Date) return v.toISOString();
  return undefined;
}

export function extractMarkdown(markdown: string): Extraction {
  const { data, body } = splitFrontMatter(markdown);
  const lines = body.replace(/\r\n?/g, "\n").split("\n");
  const blocks: Block[] = [];
  let para: string[] = [];
  let inFence = false;

  const flush = () => {
    const text = para.join("\n").trim();
    if (text) blocks.push({ kind: "paragraph", text, page: null });
    para = [];
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (FENCE.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) {
      para.push(line);
      continue;
    }
    const atx = ATX.exec(line);
    if (atx) {
      flush();
      blocks.push({
        kind: "heading",
        level: atx[1]!.length,
        text: stripInlineMarkdown(atx[2]!).trim(),
        page: null,
      });
      continue;
    }
    const next = lines[i + 1];
    if (
      line.trim() &&
      next !== undefined &&
      /^\s*(=+|-+)\s*$/.test(next) &&
      next.trim().length >= 2 &&
      para.length === 0
    ) {
      blocks.push({
        kind: "heading",
        level: next.trim().startsWith("=") ? 1 : 2,
        text: stripInlineMarkdown(line).trim(),
        page: null,
      });
      i++;
      continue;
    }
    if (!line.trim()) {
      flush();
      continue;
    }
    para.push(stripInlineMarkdown(line));
  }
  flush();

  const metadata: Extraction["metadata"] = {};
  for (const key of ["title", "tags", "aliases", "subject", "exam", "created", "updated"]) {
    const v = metaValue(data[key]);
    if (v !== undefined) metadata[key] = v;
  }
  const links = extractWikilinks(body);
  if (links.length) metadata.wikilinks = links.slice(0, 200);

  // Headings alone are valid content (an outline or syllabus); only a document with no text fails.
  if (blocks.length === 0) {
    return {
      status: "FAILED",
      errorCode: "EMPTY_EXTRACTION",
      errorMessage: "The document contains no text",
      pageCount: null,
      blocks: [],
      metadata,
    };
  }
  return { status: "OK", pageCount: null, blocks, metadata };
}
