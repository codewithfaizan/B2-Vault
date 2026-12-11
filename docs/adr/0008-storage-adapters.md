# ADR-0008: Storage port with local filesystem and Supabase Storage adapters

- Status: Accepted (2026-11-28)

## Context

Local mode stores files on disk, shared between web and worker. Serverless filesystems are ephemeral, so the preview needs object storage.

## Decision

`StoragePort { put(key, bytes, contentType), get(key), delete(key), exists(key), healthCheck() }`.

- `LocalStorage` (`STORAGE_DRIVER=local`, `STORAGE_LOCAL_DIR`, default `.data/uploads`): keys are validated (`^[a-zA-Z0-9/_-]+$`, no `..`), resolved under the root, and re-checked to stay inside it. Writes are atomic (temp file + rename).
- `SupabaseStorage` (`STORAGE_DRIVER=supabase`): Storage REST API via `fetch` with the service-role key (server-only) and a private bucket. No `@supabase/supabase-js` dependency is needed.
- Keys are generated server-side: `{userId}/{documentId}`. Original filenames are metadata only.
- Env validation forbids `STORAGE_DRIVER=local` when running on Vercel.

## Consequences

- Path traversal is structurally impossible; adapters are swappable (S3/R2/MinIO adapter is a single file).
