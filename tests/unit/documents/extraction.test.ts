import { describe, expect, it } from "vitest";
import { extractDocument } from "@/server/documents/extract";
import { extractMarkdown, splitFrontMatter } from "@/server/documents/extract-markdown";
import { extractPlainText } from "@/server/documents/extract-text";
import { decodeText, detectFileType, sanitizeFilename } from "@/server/documents/validation";
import { corruptPdf, encryptedPdf, scannedPdf, studyGuidePdf, textPdf } from "../../fixtures/pdf-factory";

const enc = (s: string) => new TextEncoder().encode(s);

describe("PDF extraction", () => {
  it("extracts text with page numbers and detects headings by font size", async () => {
    const result = await extractDocument(studyGuidePdf(), "application/pdf");
    expect(result.status).toBe("OK");
    expect(result.pageCount).toBe(3);
    expect(result.metadata.title).toBe("Physics Study Guide");
    const headings = result.blocks.filter((b) => b.kind === "heading");
    expect(headings.map((h) => h.text)).toEqual([
      "Chapter 1 Thermodynamics",
      "1.1 The First Law",
      "1.2 Entropy",
      "Chapter 2 Kinematics",
      "Chapter 3 Waves",
    ]);
    expect(headings.find((h) => h.text === "1.1 The First Law")).toMatchObject({ level: 2, page: 1 });
    const kinematics = result.blocks.find((b) => b.kind === "paragraph" && b.text.includes("Velocity"));
    expect(kinematics?.page).toBe(2);
  });

  it("removes running footers that repeat on every page", async () => {
    const result = await extractDocument(studyGuidePdf(), "application/pdf");
    expect(result.blocks.some((b) => b.text.includes("Physics Study Guide - page"))).toBe(false);
  });

  it("reports password-protected PDFs as ENCRYPTED", async () => {
    const result = await extractDocument(encryptedPdf(), "application/pdf");
    expect(result.status).toBe("ENCRYPTED");
    expect(result.errorCode).toBe("PDF_ENCRYPTED");
  });

  it("reports image-only PDFs as NEEDS_OCR instead of an empty document", async () => {
    const result = await extractDocument(scannedPdf(3), "application/pdf");
    expect(result.status).toBe("NEEDS_OCR");
    expect(result.metadata.scannedPages).toEqual(["1", "2", "3"]);
  });

  it("reports corrupt PDFs as FAILED", async () => {
    const result = await extractDocument(corruptPdf(), "application/pdf");
    expect(result.status).toBe("FAILED");
    expect(result.errorCode).toBe("PDF_CORRUPT");
  });

  it("reports a PDF with no text and no images as empty", async () => {
    const result = await extractDocument(textPdf([[]]), "application/pdf");
    expect(result.status).toBe("FAILED");
    expect(result.errorCode).toBe("EMPTY_EXTRACTION");
  });
});

describe("Markdown extraction", () => {
  it("parses front matter, headings, wikilinks and ignores headings inside code fences", () => {
    const md = [
      "---",
      "title: Entropy notes",
      "tags: [physics, thermo]",
      "---",
      "# Entropy",
      "Entropy relates to [[Second Law|the second law]] and [[Heat]].",
      "",
      "```",
      "# not a heading",
      "```",
      "## Examples",
      "Melting ice increases entropy.",
    ].join("\n");
    const r = extractMarkdown(md);
    expect(r.status).toBe("OK");
    expect(r.metadata).toMatchObject({
      title: "Entropy notes",
      tags: ["physics", "thermo"],
      wikilinks: ["Second Law", "Heat"],
    });
    expect(r.blocks.filter((b) => b.kind === "heading").map((b) => b.text)).toEqual(["Entropy", "Examples"]);
    expect(r.blocks[1]).toMatchObject({
      kind: "paragraph",
      text: "Entropy relates to the second law and Heat.",
    });
  });

  it("tolerates invalid YAML front matter", () => {
    const { data, body } = splitFrontMatter("---\n: : bad: [\n---\nBody text");
    expect(data).toEqual({});
    expect(body).toBe("Body text");
  });

  it("rejects documents with no text", () => {
    expect(extractMarkdown("---\ntitle: Empty\n---\n\n").status).toBe("FAILED");
    // An outline made only of headings is valid content (e.g. a syllabus).
    expect(extractMarkdown("# Only a heading\n").status).toBe("OK");
  });
});

describe("plain text extraction", () => {
  it("detects numbered, ALL-CAPS and underlined headings", () => {
    const text = [
      "UNIT 1 MECHANICS",
      "",
      "Forces cause acceleration.",
      "",
      "1.1 Newton's laws",
      "",
      "Every action has a reaction.",
      "",
      "Summary",
      "=======",
      "",
      "Done.",
    ].join("\n");
    const r = extractPlainText(text);
    expect(r.blocks.filter((b) => b.kind === "heading").map((b) => b.text)).toEqual([
      "UNIT 1 MECHANICS",
      "1.1 Newton's laws",
      "Summary",
    ]);
  });

  it("preserves multilingual text and falls back from invalid UTF-8", async () => {
    const r = await extractDocument(
      enc("熱力学の第一法則\n\nエネルギーは保存される。\n\nΕντροπία αυξάνεται."),
      "text/plain",
    );
    expect(r.status).toBe("OK");
    expect(r.blocks.map((b) => b.text).join(" ")).toContain("エネルギーは保存される");
    const latin1 = new Uint8Array([0x63, 0x61, 0x66, 0xe9, 0x20, 0x74, 0x65, 0x78, 0x74]); // "café text" in Windows-1252
    expect(decodeText(latin1)).toEqual({ text: "café text", encoding: "windows-1252" });
  });
});

describe("upload validation", () => {
  it("accepts files whose content matches the extension", () => {
    expect(detectFileType("notes.pdf", studyGuidePdf()).format).toBe("pdf");
    expect(detectFileType("notes.MD", enc("# hi")).mimeType).toBe("text/markdown");
    expect(detectFileType("notes.txt", enc("hello")).mimeType).toBe("text/plain");
  });

  it("rejects unsupported types, spoofed extensions, binary text files and empty files", () => {
    expect(() => detectFileType("photo.png", enc("x"))).toThrow(/Unsupported file type/);
    expect(() => detectFileType("fake.pdf", enc("hello"))).toThrow(/not a valid PDF/);
    expect(() => detectFileType("doc.txt", studyGuidePdf())).toThrow(/does not match/);
    expect(() => detectFileType("doc.md", new Uint8Array([0x68, 0x00, 0x69]))).toThrow(/binary/);
    expect(() => detectFileType("archive.txt", enc("PK\u0003\u0004rest"))).toThrow(/does not match/);
    expect(() => detectFileType("empty.txt", new Uint8Array())).toThrow(/empty/);
  });

  it("sanitises filenames (path components and control characters)", () => {
    expect(sanitizeFilename("../../etc/passwd")).toBe("passwd");
    expect(sanitizeFilename("C:\\Users\\x\\notes\u0000.md")).toBe("notes.md");
    expect(sanitizeFilename("")).toBe("document");
  });
});
