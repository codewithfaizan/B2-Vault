import { extractMarkdown } from "./extract-markdown";
import { extractPdf } from "./extract-pdf";
import { extractPlainText } from "./extract-text";
import { LIMITS, failed, type Extraction } from "./types";
import { decodeText } from "./validation";

export async function extractDocument(bytes: Uint8Array, mimeType: string): Promise<Extraction> {
  if (mimeType === "application/pdf") return extractPdf(bytes);
  if (mimeType === "text/markdown" || mimeType === "text/plain") {
    const { text, encoding } = decodeText(bytes);
    if (text.length > LIMITS.maxChars)
      return failed("DOCUMENT_TOO_LARGE", "This document contains too much text to index.");
    const result = mimeType === "text/markdown" ? extractMarkdown(text) : extractPlainText(text);
    if (encoding !== "utf-8") result.metadata.encoding = encoding;
    return result;
  }
  return {
    status: "UNSUPPORTED",
    errorCode: "UNSUPPORTED_FORMAT",
    errorMessage: `Unsupported format ${mimeType}`,
    pageCount: null,
    blocks: [],
    metadata: {},
  };
}
