# ADR-0011: Obsidian exchange is a one-way export with hash-based conflict detection

- Status: Accepted (2026-12-05)

## Context

Learners keep notes in Obsidian. The workspace must export notes, exam pages and roadmaps to a vault and import Markdown back, without ever corrupting or silently overwriting what the learner edited in the vault (PRD FR-019/FR-020). The app may run on a laptop (vault on the same disk) or on Vercel (no access to the learner's disk).

Two-way live sync (watching the vault, merging edits) would need a long-running file watcher, three-way merges of free text, and rules for deletions and renames — a large source of data-loss bugs for little benefit to a single learner.

## Decision

- **Export is deterministic.** `src/server/domain/obsidian.ts` renders the same input to byte-identical Markdown (YAML front matter + wikilinks into `PersonalAIWorkspace/…`), so "unchanged" is a hash comparison.
- **Two delivery paths:** a zip download (works everywhere) and, on local installs only (`OBSIDIAN_VAULT_PATH`, `APP_ENV` local/test), a direct write into `<vault>/PersonalAIWorkspace`.
- **Vault sync never overwrites edits.** For each file the app stores the hash it last wrote (`VaultFile`). It overwrites a file only when the bytes on disk still hash to that value. Anything else — edited in Obsidian, created there, a symlink — is reported as a conflict and left untouched. The learner resolves each conflict explicitly: _overwrite_ (take the workspace version) or _keep vault version_ (import the vault's edits into the note as a new note version, then rewrite the file). Files are never deleted; writes are atomic.
- **Import is idempotent and version-aware.** Exported notes carry `paw_id` and `paw_version`. Importing one updates that note only if the version still matches (else `conflict`). Other Markdown upserts a note by a slug derived from its path, so re-importing a vault changes nothing, and notes written in the app are never replaced. Imported notes can also be indexed as documents for search and grounded Q&A.

## Consequences

- \+ No silent data loss in either direction; every overwrite is an explicit choice; note history keeps every version.
- \+ Works without a background process and on serverless (zip path).
- − Not live: the learner syncs on demand. Renames in the vault are seen as new files on import.
- − Deleting a file in the vault does not delete the note (the next sync re-creates the file). Deleting notes is done in the app.
