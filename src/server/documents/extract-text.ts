import { isPlainTextHeading, numberedHeadingDepth, type Block } from "@/server/domain/documents/blocks";
import type { Extraction } from "./types";

export function extractPlainText(text: string): Extraction {
  const lines = text.replace(/^﻿/, "").replace(/\r\n?/g, "\n").split("\n");
  const blocks: Block[] = [];
  let para: string[] = [];
  const flush = () => {
    const t = para.join("\n").trim();
    if (t) blocks.push({ kind: "paragraph", text: t, page: null });
    para = [];
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const next = lines[i + 1];
    if (!line.trim()) {
      flush();
      continue;
    }
    if (/^\s*(=+|-+)\s*$/.test(line)) continue; // underline of a previous heading
    const prevBlank = i === 0 || !lines[i - 1]!.trim();
    if (
      prevBlank &&
      isPlainTextHeading(line, next) &&
      (next === undefined || !next.trim() || /^\s*(=+|-+)\s*$/.test(next))
    ) {
      flush();
      const underline = next && /^\s*=+\s*$/.test(next) ? 1 : next && /^\s*-+\s*$/.test(next) ? 2 : undefined;
      blocks.push({
        kind: "heading",
        level: underline ?? numberedHeadingDepth(line) ?? 1,
        text: line.trim(),
        page: null,
      });
      continue;
    }
    para.push(line.trim());
  }
  flush();
  if (!blocks.some((b) => b.kind === "paragraph")) {
    return {
      status: "FAILED",
      errorCode: "EMPTY_EXTRACTION",
      errorMessage: "The document contains no text",
      pageCount: null,
      blocks: [],
      metadata: {},
    };
  }
  return { status: "OK", pageCount: null, blocks, metadata: {} };
}
