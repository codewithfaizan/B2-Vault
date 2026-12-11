import { extractTextItems, getDocumentProxy, getMeta, inspectPages } from "unpdf";
import { linesToBlocks, removeRepeatedLines, type FontLine } from "@/server/domain/documents/blocks";
import { failed, LIMITS, type Extraction } from "./types";

type StructuredItem = Awaited<ReturnType<typeof extractTextItems>>["items"][number][number];

/** Groups positioned text items into visual lines with a representative font size. */
export function itemsToLines(pages: StructuredItem[][]): FontLine[] {
  const lines: FontLine[] = [];
  pages.forEach((items, pageIdx) => {
    let text = "";
    let size = 0;
    let bold = false;
    let y: number | null = null;
    let prevLineY: number | null = null;
    const push = () => {
      const t = text.replace(/\s+/g, " ").trim();
      if (t && y !== null) {
        lines.push({
          text: t,
          fontSize: size || 10,
          bold,
          page: pageIdx + 1,
          gapBefore: prevLineY === null ? Infinity : Math.abs(prevLineY - y),
        });
        prevLineY = y;
      }
      text = "";
      size = 0;
      bold = false;
      y = null;
    };
    for (const item of items) {
      if (y !== null && Math.abs(item.y - y) > Math.max(2, (item.fontSize || size) * 0.5) && item.str.trim())
        push();
      if (item.str.trim()) {
        if (y === null) y = item.y;
        size = Math.max(size, item.fontSize);
        if (/bold|black|heavy/i.test(item.fontFamily)) bold = true;
        if (text && !/\s$/.test(text) && !/^\s/.test(item.str)) text += " ";
      }
      text += item.str;
      if (item.hasEOL) push();
    }
    push();
  });
  return lines;
}

function errorName(e: unknown): string {
  return (e as { name?: string } | null)?.name ?? "";
}

export async function extractPdf(bytes: Uint8Array): Promise<Extraction> {
  let pdf: Awaited<ReturnType<typeof getDocumentProxy>>;
  try {
    // Copy: PDF.js may transfer (detach) the buffer it is given.
    pdf = await getDocumentProxy(new Uint8Array(bytes), { stopAtErrors: false });
  } catch (e) {
    if (errorName(e) === "PasswordException" || /password/i.test(String((e as Error)?.message))) {
      return {
        status: "ENCRYPTED",
        errorCode: "PDF_ENCRYPTED",
        errorMessage: "This PDF is password-protected. Remove the password and upload it again.",
        pageCount: null,
        blocks: [],
        metadata: {},
      };
    }
    return failed("PDF_CORRUPT", "This PDF could not be read. It may be damaged or incomplete.");
  }

  try {
    const pageCount = pdf.numPages;
    if (pageCount > LIMITS.maxPages) {
      return failed(
        "DOCUMENT_TOO_LARGE",
        `PDFs are limited to ${LIMITS.maxPages} pages (this one has ${pageCount}).`,
        pageCount,
      );
    }
    const metadata: Extraction["metadata"] = {};
    try {
      const { info } = await getMeta(pdf);
      if (info.Title) metadata.title = String(info.Title).slice(0, 300);
      if (info.Author) metadata.author = String(info.Author).slice(0, 200);
      if (info.Language) metadata.language = String(info.Language).slice(0, 20);
    } catch {
      /* metadata is optional */
    }

    const { items } = await extractTextItems(pdf);
    const inspection = await inspectPages(pdf);
    const scannedPages = inspection.pages
      .map((p, i) => ({ p, page: i + 1 }))
      .filter(({ p }) => p.textLength < 15 && (p.imageCount > 0 || p.imageCoverage > 0.3))
      .map(({ page }) => page);

    const lines = removeRepeatedLines(itemsToLines(items), pageCount);
    const totalChars = lines.reduce((n, l) => n + l.text.length, 0);
    if (totalChars > LIMITS.maxChars) {
      return failed("DOCUMENT_TOO_LARGE", "This document contains too much text to index.", pageCount);
    }
    if (totalChars < 20) {
      if (scannedPages.length > 0) {
        return {
          status: "NEEDS_OCR",
          errorCode: "PDF_SCANNED",
          errorMessage:
            "This PDF appears to be scanned images without a text layer. OCR is required before it can be searched.",
          pageCount,
          blocks: [],
          metadata: { ...metadata, scannedPages: scannedPages.slice(0, 200).map(String) },
        };
      }
      return failed("EMPTY_EXTRACTION", "No text could be extracted from this PDF.", pageCount);
    }
    if (scannedPages.length) metadata.scannedPages = scannedPages.slice(0, 200).map(String);
    return { status: "OK", pageCount, blocks: linesToBlocks(lines), metadata };
  } catch (e) {
    if (errorName(e) === "PasswordException") {
      return {
        status: "ENCRYPTED",
        errorCode: "PDF_ENCRYPTED",
        errorMessage: "This PDF is password-protected.",
        pageCount: null,
        blocks: [],
        metadata: {},
      };
    }
    return failed("PDF_CORRUPT", "This PDF could not be read. It may be damaged or incomplete.");
  } finally {
    await pdf.loadingTask.destroy().catch(() => undefined);
  }
}
