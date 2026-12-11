/** Normalises a title for uniqueness checks: case/whitespace/punctuation-insensitive, Unicode-safe. */
export function normalizeTitle(title: string): string {
  return title
    .normalize("NFKC")
    .toLocaleLowerCase("en")
    .replace(/[\s ]+/g, " ")
    .replace(/^[\s\p{P}]+|[\s\p{P}]+$/gu, "")
    .trim();
}

/** Filesystem- and URL-safe slug (keeps Unicode letters, e.g. for non-English note titles). */
export function slugify(input: string, maxLength = 80): string {
  const slug = input
    .normalize("NFKC")
    .toLocaleLowerCase("en")
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, maxLength)
    .replace(/-+$/g, "");
  return slug || "untitled";
}

export function collapseWhitespace(s: string): string {
  return s
    .replace(/[ \t\f\v ]+/g, " ")
    .replace(/\s*\n\s*/g, "\n")
    .trim();
}
