# ADR-0003: PostgreSQL full-text search for retrieval (no embeddings in MVP)

- Status: Accepted (2026-11-28)

## Context

Grounded Q&A, question generation and search need retrieval over the user's documents. Embedding APIs would add a dependency, quota consumption and re-indexing complexity. pgvector availability varies across hosts. Exam material is keyword-dense (terms, formulae names, headings), which suits lexical search.

## Decision

- `DocumentChunk.search` is a stored generated `tsvector`:
  `setweight(to_tsvector('english', heading), 'A') || setweight(to_tsvector('english', text), 'B') || setweight(to_tsvector('simple', text), 'D')`, with a GIN index.
- Queries use `websearch_to_tsquery` (english OR simple) ranked by `ts_rank_cd`, with metadata filters (exam, document, kind) and a mandatory `userId` predicate.
- A substring (`ILIKE`) fallback runs when FTS yields nothing (covers CJK and other non-space-delimited scripts at personal scale).
- The retrieval module exposes `search(userId, query, filters)`. A hybrid or vector strategy can be added behind it later without touching callers.

## Consequences

- Works identically on embedded PG, Docker, native PG and Supabase; no extra cost.
  − No semantic matching for paraphrases; mitigated by heading weighting and the simple-config fallback. Retrieval quality is tracked with Recall@K in `tests/evals`.
