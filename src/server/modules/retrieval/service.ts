import {
  HIGHLIGHT_END,
  HIGHLIGHT_START,
  type ChunkDto,
  type SearchQuery,
  type SearchResultDto,
} from "@/contracts/documents";
import { Prisma } from "@/generated/prisma/client";
import type { DbOrTx } from "@/server/db/client";

interface Row {
  chunkId: string;
  documentId: string;
  documentTitle: string;
  documentKind: SearchResultDto["documentKind"];
  pageStart: number | null;
  pageEnd: number | null;
  headingPath: string;
  snippet: string;
  score: number;
}

export type SearchFilters = Omit<SearchQuery, "q" | "limit">;

function filterSql(userId: string, f: SearchFilters): Prisma.Sql {
  const parts = [Prisma.sql`c."userId" = ${userId}`, Prisma.sql`d.status = 'READY'`];
  if (f.examId) parts.push(Prisma.sql`d."examId" = ${f.examId}`);
  if (f.documentId) parts.push(Prisma.sql`d.id = ${f.documentId}`);
  if (f.kind) parts.push(Prisma.sql`d.kind = ${f.kind}::"DocumentKind"`);
  return Prisma.join(parts, " AND ");
}

const headlineOpts = `StartSel=${HIGHLIGHT_START}, StopSel=${HIGHLIGHT_END}, MaxWords=45, MinWords=20, MaxFragments=2, FragmentDelimiter=" … "`;

/**
 * Ranked full-text search over the user's READY documents (english + simple configurations),
 * with a substring fallback for queries FTS cannot tokenize (stop-words only, CJK, symbols).
 * Always scoped by userId.
 */
/**
 * Terms of a natural-language question joined with OR (websearch syntax). Only letters and digits
 * survive, so websearch operators (quotes, leading "-") cannot be injected; the literal word "or" is
 * dropped because it is an operator.
 */
export function anyTermsQuery(text: string, maxTerms = 32): string {
  const terms = (text.toLocaleLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter(
    (t) => t.length > 1 && t !== "or",
  );
  return [...new Set(terms)].slice(0, maxTerms).join(" or ");
}

export async function searchChunks(
  db: DbOrTx,
  userId: string,
  query: string,
  filters: SearchFilters,
  limit = 10,
  opts: { match?: "all" | "any" } = {},
): Promise<SearchResultDto[]> {
  const q = query.trim().slice(0, 300);
  if (!q) return [];
  const where = filterSql(userId, filters);
  // "all" (search box): every term must match. "any" (questions for grounding): chunks matching more
  // terms rank higher; English stop-words are ignored, falling back to the simple config if none remain.
  const anyQ = opts.match === "any" ? anyTermsQuery(q) : "";
  const tsquery =
    opts.match === "any"
      ? Prisma.sql`CASE WHEN numnode(websearch_to_tsquery('english', ${anyQ})) > 0
                        THEN websearch_to_tsquery('english', ${anyQ})
                        ELSE websearch_to_tsquery('simple', ${anyQ}) END`
      : Prisma.sql`websearch_to_tsquery('english', ${q}) || websearch_to_tsquery('simple', ${q})`;

  const fts = await db.$queryRaw<Row[]>`
    WITH q AS (SELECT ${tsquery} AS query)
    SELECT c.id AS "chunkId", c."documentId", d.title AS "documentTitle", d.kind::text AS "documentKind",
           c."pageStart", c."pageEnd", c."headingPath",
           ts_headline('simple', c.text, q.query, ${headlineOpts}) AS snippet,
           ts_rank_cd(c.search, q.query, 32)::float8 AS score
    FROM "DocumentChunk" c
    JOIN "Document" d ON d.id = c."documentId"
    CROSS JOIN q
    WHERE ${where} AND numnode(q.query) > 0 AND c.search @@ q.query
    ORDER BY score DESC, d."createdAt" DESC, c.ordinal ASC
    LIMIT ${limit}`;
  if (fts.length > 0)
    return fts.map((r) => ({ ...r, score: Number(r.score), matchType: "fulltext" as const }));

  const pattern = `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
  const sub = await db.$queryRaw<Array<Omit<Row, "snippet" | "score"> & { text: string }>>`
    SELECT c.id AS "chunkId", c."documentId", d.title AS "documentTitle", d.kind::text AS "documentKind",
           c."pageStart", c."pageEnd", c."headingPath", c.text
    FROM "DocumentChunk" c JOIN "Document" d ON d.id = c."documentId"
    WHERE ${where} AND c.text ILIKE ${pattern}
    ORDER BY d."createdAt" DESC, c.ordinal ASC
    LIMIT ${limit}`;
  return sub.map(({ text, ...r }) => ({
    ...r,
    snippet: substringSnippet(text, q),
    score: 0,
    matchType: "substring" as const,
  }));
}

export function substringSnippet(text: string, q: string, radius = 120): string {
  const idx = text.toLocaleLowerCase().indexOf(q.toLocaleLowerCase());
  if (idx === -1) return text.slice(0, radius * 2);
  const start = Math.max(0, idx - radius);
  const end = Math.min(text.length, idx + q.length + radius);
  return `${start > 0 ? "…" : ""}${text.slice(start, idx)}${HIGHLIGHT_START}${text.slice(idx, idx + q.length)}${HIGHLIGHT_END}${text.slice(idx + q.length, end)}${end < text.length ? "…" : ""}`;
}

/** Full chunks for grounding/citations, ownership-checked. Preserves the requested order. */
export async function getChunksByIds(
  db: DbOrTx,
  userId: string,
  ids: string[],
): Promise<Array<ChunkDto & { documentTitle: string }>> {
  if (!ids.length) return [];
  const rows = await db.documentChunk.findMany({
    where: { id: { in: ids }, userId },
    select: {
      id: true,
      documentId: true,
      ordinal: true,
      pageStart: true,
      pageEnd: true,
      headingPath: true,
      text: true,
      document: { select: { title: true } },
    },
  });
  const byId = new Map(rows.map((r) => [r.id, r]));
  return ids
    .map((id) => byId.get(id))
    .filter((r): r is NonNullable<typeof r> => !!r)
    .map(({ document, ...r }) => ({ ...r, documentTitle: document.title }));
}

/** Retrieval for grounding: top-K full chunks for a question. */
export async function retrieveContext(
  db: DbOrTx,
  userId: string,
  query: string,
  filters: SearchFilters,
  k = 6,
): Promise<Array<ChunkDto & { documentTitle: string; score: number }>> {
  const hits = await searchChunks(db, userId, query, filters, k, { match: "any" });
  const chunks = await getChunksByIds(
    db,
    userId,
    hits.map((h) => h.chunkId),
  );
  const score = new Map(hits.map((h) => [h.chunkId, h.score]));
  return chunks.map((c) => ({ ...c, score: score.get(c.id) ?? 0 }));
}
