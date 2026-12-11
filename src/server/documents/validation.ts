import { AppError } from "@/server/http/errors";
import type { DocumentFormat } from "./types";

const ascii = (bytes: Uint8Array, start: number, len: number) =>
  String.fromCharCode(...bytes.subarray(start, Math.min(bytes.length, start + len)));

export interface DetectedType {
  format: DocumentFormat;
  mimeType: string;
}

/**
 * Decides the file type from the extension AND verifies the content (magic bytes / binary sniffing).
 * The browser-supplied MIME type is never trusted.
 */
export function detectFileType(filename: string, bytes: Uint8Array): DetectedType {
  const ext = /\.[^./\\]+$/.exec(filename.toLowerCase())?.[0] ?? "";
  if (bytes.length === 0) throw new AppError("VALIDATION_ERROR", "The file is empty");

  if (ext === ".pdf") {
    if (!ascii(bytes, 0, 1024).includes("%PDF-")) {
      throw new AppError("UNSUPPORTED_MEDIA_TYPE", "This file is not a valid PDF (missing PDF header)");
    }
    return { format: "pdf", mimeType: "application/pdf" };
  }
  if (ext === ".md" || ext === ".markdown" || ext === ".txt") {
    const head = bytes.subarray(0, 65_536);
    const sig = ascii(bytes, 0, 5);
    const isUtf16 = (head[0] === 0xff && head[1] === 0xfe) || (head[0] === 0xfe && head[1] === 0xff);
    if (
      sig.startsWith("%PDF") ||
      sig.startsWith("PK\u0003\u0004") ||
      sig.startsWith("MZ") ||
      (!isUtf16 && head.includes(0))
    ) {
      throw new AppError(
        "UNSUPPORTED_MEDIA_TYPE",
        "File content does not match its extension (binary data in a text file)",
      );
    }
    return ext === ".txt"
      ? { format: "text", mimeType: "text/plain" }
      : { format: "markdown", mimeType: "text/markdown" };
  }
  throw new AppError(
    "UNSUPPORTED_MEDIA_TYPE",
    "Unsupported file type. Upload a PDF, Markdown (.md) or text (.txt) file.",
  );
}

/** Strips directories and control characters from a client-supplied filename (display only). */
export function sanitizeFilename(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? "document";
  const clean = base
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .trim()
    .slice(0, 255);
  return clean || "document";
}

/** UTF-8 (with BOM), UTF-16 (BOM) or Windows-1252 fallback. */
export function decodeText(bytes: Uint8Array): { text: string; encoding: string } {
  if (bytes[0] === 0xff && bytes[1] === 0xfe)
    return { text: new TextDecoder("utf-16le").decode(bytes.subarray(2)), encoding: "utf-16le" };
  if (bytes[0] === 0xfe && bytes[1] === 0xff)
    return { text: new TextDecoder("utf-16be").decode(bytes.subarray(2)), encoding: "utf-16be" };
  try {
    return {
      text: new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(bytes),
      encoding: "utf-8",
    };
  } catch {
    return { text: new TextDecoder("windows-1252").decode(bytes), encoding: "windows-1252" };
  }
}
