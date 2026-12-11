# System Architecture

## 1. Shape: modular monolith in one package

One Next.js application and one Node.js worker process share a single TypeScript codebase (one `package.json`). Module boundaries are directories with lint-enforced import rules, not npm workspaces. Workspaces would add build plumbing (project references, `transpilePackages`, per-package configs) without changing runtime behaviour. See [ADR-0001](../adr/0001-modular-monolith.md).

```text
src/
  app/                 Next.js App Router: pages (UI) and route handlers (REST API)
  components/          React components (ui/ = shadcn primitives). No server imports.
  lib/                 Client-safe helpers (fetch client, formatting).
  contracts/           Zod schemas for API requests/responses, shared by client and server.
  server/              Server-only code. Never imported by components/ or lib/.
    config/            Environment parsing and validation (Zod).
    http/              Route-handler wrapper: auth, origin check, body validation, error mapping.
    db/                Prisma client factory, transaction helpers, DB error mapping.
    auth/              Password hashing, sessions, current-user resolution.
    domain/            PURE logic, no I/O: planner, prerequisite graph, chunking, syllabus
                       parsing, scoring, mastery, citation validation.
    modules/           Application services per bounded context (each owns its repository queries):
      exams/  documents/  retrieval/  planning/  assessments/  chat/  agent/
      notes/  analytics/  memory/  account/  audit/
    ai/                AI gateway: provider interface, Gemini + Mock providers, task definitions
                       (prompt + schema + mock fixture), policy (free-only, quotas), usage accounting.
    storage/           Storage port + adapters: local filesystem, Supabase Storage.
    jobs/              Postgres-backed job queue, step runner, handler registry, drain loop.
    observability/     Structured JSON logger with redaction.
  generated/prisma/    Prisma client (generated, git-ignored).
worker/index.ts        Worker entry point: drains the job queue.
prisma/                schema.prisma, migrations, seed.
```

### Dependency rules (enforced with ESLint `no-restricted-imports`)

```text
app (pages, route handlers) ──► server/modules ──► server/domain (pure)
        │                            │──► server/ai (via AiService only)
        │                            │──► server/storage (via StoragePort)
        │                            │──► server/jobs (via JobQueue)
        ▼                            └──► server/db
components, lib ──► contracts      (never server/*)
server/domain ──► nothing outside domain (no Prisma, no AI, no storage)
```

## 2. Runtime topology

### Environment A — local (Windows 11, WSL2 or Docker)

```text
Browser ──► Next.js (npm run dev, :3000) ──► PostgreSQL (embedded :54329 | Docker | native)
                     │                              ▲
                     │ enqueue job                  │ claim (FOR UPDATE SKIP LOCKED)
                     ▼                              │
              AgentJob table  ◄────────── Worker (npm run worker:dev)
                     │
          .data/uploads (local filesystem, shared by web + worker)
                     │
                     └──► Gemini Developer API (free tier) — or Mock provider
```

### Environment B — cloud preview

```text
Browser ──► Vercel (Next.js, Fluid Compute, Node runtime)
              │  ├─ route handlers enqueue jobs and kick a bounded drain with after()
              │  └─ /api/jobs/drain (Vercel Cron / GitHub Actions schedule, CRON_SECRET)
              ├──► Supabase Postgres (preview project; pooled URL at runtime, direct URL for migrations)
              ├──► Supabase Storage (private bucket, service-role key server-side only)
              └──► Gemini Developer API (separate preview API key / project)
```

Local and preview share **no** credentials, databases or buckets. `APP_ENV` (`local | test | preview | production`) drives safety rules. For example, `db:reset` refuses to run unless `APP_ENV` is `local` or `test` and the database host is a loopback address. Production deployments require `STORAGE_DRIVER=supabase` and `CRON_SECRET`.

## 3. Key flows

### 3.1 Document ingestion

1. `POST /api/documents` (multipart) validates the size, extension and magic bytes, then computes a SHA-256 hash and rejects duplicates.
2. The file is stored under a generated key (`{userId}/{documentId}`); user-supplied names never form paths. A `Document` row is created (`QUEUED`) and a `document.process` job is enqueued in the same transaction.
3. The worker claims the job. Steps: `extract` → `chunk` → `index`. Each step checkpoints.
   - PDF: `unpdf` extracts text items with font sizes; headings are detected by font size and numbering patterns. Pages are inspected for scans (`NEEDS_OCR`), password protection (`ENCRYPTED`) and corruption (`FAILED`).
   - Markdown: ATX headings and front matter. TXT: numbered and upper-case heading heuristics.
4. Chunks are written atomically (delete + insert in one transaction), with page span, heading path, ordinal and content hash. A generated `tsvector` column feeds a GIN index.
5. The document moves to `READY`. If the document was deleted mid-processing, the job ends `CANCELLED` and writes nothing.

### 3.2 Roadmap generation (hybrid)

```text
topics + prerequisites + availability + mastery + targetDate
        │
        ▼
domain/planner (pure, deterministic) ── validate → cycle check → priority → topo order
        │                                → capacity → schedule LEARN/PRACTICE/REVISE → feasibility
        ▼
StudyPlanVersion (immutable, inputHash-deduplicated) + StudyTask rows
        │
        └─ optional, user-initiated: Gemini explains prioritisation / suggests activities
           (validated; every topicId must exist; cannot change dates or rules)
```

### 3.3 Assessment

Generation is AI-assisted: questions are grounded in retrieved chunks, Zod-validated, and every `topicId` is checked against the syllabus. Without AI, a deterministic generator builds recall and explain questions from headings and chunks. Scoring: MCQ is deterministic. Descriptive answers are evaluated by Gemini against a versioned rubric; criterion scores are clamped and re-summed. Without AI, the learner self-assesses against the rubric and model answer. Results update topic mastery with an exponential moving average, and every change is logged in `ProgressRecord`.

### 3.4 Grounded Q&A

Retrieve top-K chunks (FTS) → prompt with chunks labelled `[S1]…[Sn]` inside a delimited, explicitly untrusted block → stream the answer → post-validate citation markers against the retrieved set → persist the message with resolved citations (document, page, chunk) and a coverage score.

### 3.5 Jobs

`AgentJob` rows are the source of truth. A worker claims a job with an `UPDATE … WHERE id = (SELECT … FOR UPDATE SKIP LOCKED)` and a lease (`lockedUntil`), which it renews with a heartbeat. Each handler is a list of named steps, and completed steps are recorded in `AgentJobStep`, so a retry resumes after the last completed step. Failures retry with exponential backoff up to `maxAttempts`. Expired leases are reclaimed (crash recovery). A cancellation request is honoured between steps. `(userId, idempotencyKey)` is unique, so a duplicate enqueue returns the existing job.

## 4. Data model

```mermaid
erDiagram
  User ||--o| LearnerProfile : has
  User ||--o{ Session : has
  User ||--o{ Exam : owns
  Exam ||--o{ Subject : contains
  Subject ||--o{ SyllabusTopic : contains
  SyllabusTopic ||--o{ SyllabusTopic : "parent of"
  SyllabusTopic ||--o{ TopicPrerequisite : "requires"
  User ||--o{ Document : owns
  Exam ||--o{ Document : "optionally groups"
  Document ||--o{ DocumentChunk : "split into"
  Exam ||--o| StudyPlan : has
  StudyPlan ||--o{ StudyPlanVersion : "immutable versions"
  StudyPlanVersion ||--o{ StudyTask : schedules
  SyllabusTopic ||--o{ StudyTask : "targets"
  User ||--o{ StudySession : logs
  StudyTask ||--o{ StudySession : "worked in"
  Exam ||--o{ Assessment : has
  Assessment ||--o{ Question : contains
  Question ||--o{ Attempt : "answered by"
  SyllabusTopic ||--o{ ProgressRecord : "mastery history"
  User ||--o{ AIRequest : makes
  AIRequest ||--o{ AIUsageEvent : records
  User ||--o{ AgentJob : runs
  AgentJob ||--o{ AgentJobStep : "checkpointed steps"
  User ||--o{ AuditEvent : "actor of"
  User ||--o{ Note : owns
  Note ||--o{ NoteVersion : history
  User ||--o{ MemoryItem : owns
  User ||--o{ ChatThread : owns
  ChatThread ||--o{ ChatMessage : contains
```

Conventions:

- UUID primary keys (`@default(uuid())`); timestamps in UTC; study dates stored as `DATE`.
- Every user-owned table carries `userId` (denormalised on children), so ownership checks are a single indexed predicate.
- Cascading deletes follow ownership (deleting an exam deletes its subjects, topics, plan and assessments; documents survive with `examId = NULL`).
- Uniqueness: `User.email`; `(userId, name)` on Exam; `(examId, name)` on Subject; `(subjectId, normalizedTitle)` on SyllabusTopic; `(userId, contentHash)` on Document; `(planId, versionNumber)` and `(planId, inputHash)` on StudyPlanVersion; `(userId, idempotencyKey)` on AgentJob; `(questionId, attemptNumber)` on Attempt.
- Optimistic concurrency via a `version` column on Exam and Note.
- `DocumentChunk.search` is a generated `tsvector` (English and simple configurations) with a GIN index, created in migration SQL.
- DB check constraints (raw SQL): no self-prerequisite; non-negative minutes; mastery within [0, 1].

## 5. API design

REST under `/api/*`, JSON in and out, envelope `{ "data": … }` or `{ "error": { "code", "message", "details?", "requestId" } }`. All request bodies and queries are validated with Zod schemas from `src/contracts`. Mutations require a same-origin `Origin` header (CSRF defence on top of `SameSite=Lax` cookies). Cross-user resource IDs return **404**, never 403.

| Area              | Endpoints                                                                                                                                                                                                                                                                                                                                        |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Health            | `GET /api/health`, `GET /api/health/ready`                                                                                                                                                                                                                                                                                                       |
| Auth              | `POST /api/auth/register`, `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/me`                                                                                                                                                                                                                                                   |
| Exams             | `GET/POST /api/exams`, `GET/PATCH/DELETE /api/exams/:id`                                                                                                                                                                                                                                                                                         |
| Subjects & topics | `GET/POST /api/exams/:id/subjects`, `PATCH/DELETE /api/subjects/:id`, `GET /api/exams/:id/syllabus` (subjects + topic tree + prerequisites), `POST /api/subjects/:id/topics`, `PATCH/DELETE /api/topics/:id`, `PUT /api/topics/:id/prerequisites`                                                                                                |
| Syllabus          | `POST /api/exams/:id/syllabus/extract` (preview), `POST /api/exams/:id/syllabus/import` (commit)                                                                                                                                                                                                                                                 |
| Documents         | `GET/POST /api/documents`, `GET/DELETE /api/documents/:id`, `POST /api/documents/:id/reprocess`, `GET /api/documents/:id/chunks`, `GET /api/documents/:id/file`                                                                                                                                                                                  |
| Search            | `GET /api/search?q=&examId=&documentId=&kind=&limit=`                                                                                                                                                                                                                                                                                            |
| Planning          | `GET /api/exams/:id/plan`, `POST /api/exams/:id/plan/versions` (201 new / 200 identical input), `POST /api/exams/:id/plan/adapt`, `GET /api/plan-versions/:id`, `POST /api/plan-versions/:id/activate`, `POST /api/plan-versions/:id/explain` (AI, advisory), `GET /api/tasks?from=&to=&examId=&status=&includeOverdue=`, `PATCH /api/tasks/:id` |
| Study sessions    | `GET/POST /api/study-sessions`, `PATCH /api/study-sessions/:id`                                                                                                                                                                                                                                                                                  |
| Assessments       | `GET/POST /api/assessments`, `POST /api/assessments/generate` (deterministic / ai / auto, idempotency key), `GET/DELETE /api/assessments/:id`, `POST /api/assessments/:id/submit` (`expectedSubmissionCount`), `POST /api/attempts/:id/self-evaluate`                                                                                            |
| Chat              | `GET/POST /api/chat/threads`, `GET/PATCH/DELETE /api/chat/threads/:id`, `POST /api/chat/threads/:id/messages` (returns the stored learner message and grounded reply; not streamed — replies are short structured JSON)                                                                                                                          |
| AI                | `GET /api/ai/status`, `POST /api/ai/consent`, `DELETE /api/ai/consent`, `POST /api/ai/test` (connection check), `POST /api/ask` (grounded Q&A)                                                                                                                                                                                                   |
| Jobs & agent      | `GET /api/jobs`, `GET /api/jobs/:id`, `POST /api/jobs/:id/cancel`, `POST /api/jobs/:id/retry`, `GET/POST /api/jobs/drain` (cron, bearer `CRON_SECRET`), `GET /api/agent/workflows`, `GET/POST /api/agent/runs` (202 started / 200 identical run already active)                                                                                  |
| Analytics         | `GET /api/analytics/overview`, `POST /api/analytics/weekly-summary`                                                                                                                                                                                                                                                                              |
| Notes & Obsidian  | `GET/POST /api/notes`, `GET/PATCH /api/notes/:id`, `GET /api/export/obsidian` (zip), `POST /api/export/obsidian/sync` (local vault), `POST /api/import/markdown`                                                                                                                                                                                 |
| Memory            | `GET/POST /api/memory`, `PATCH/DELETE /api/memory/:id`                                                                                                                                                                                                                                                                                           |
| Profile & account | `GET/PATCH /api/profile`, `GET /api/account/export`, `DELETE /api/account`                                                                                                                                                                                                                                                                       |

## 6. Cross-cutting decisions

| Concern     | Decision                                                          | ADR                                                 |
| ----------- | ----------------------------------------------------------------- | --------------------------------------------------- |
| Structure   | Single-package modular monolith                                   | [0001](../adr/0001-modular-monolith.md)             |
| AI provider | Gemini free tier via Interactions API; Mock provider; no fallback | [0002](../adr/0002-gemini-free-tier-only.md)        |
| Retrieval   | PostgreSQL full-text search; no embeddings in MVP                 | [0003](../adr/0003-postgres-full-text-retrieval.md) |
| Jobs        | PostgreSQL job table + worker; serverless drain for preview       | [0004](../adr/0004-postgres-job-queue.md)           |
| Local DB    | embedded-postgres; Docker Compose and native PG supported         | [0005](../adr/0005-local-database-strategy.md)      |
| Auth        | First-party email/password + DB sessions                          | [0006](../adr/0006-first-party-session-auth.md)     |
| Planning    | Deterministic planner, AI advisory only                           | [0007](../adr/0007-deterministic-planner.md)        |
| Storage     | Storage port; local FS and Supabase adapters                      | [0008](../adr/0008-storage-adapters.md)             |
| Rendering   | Next 16 Cache Components on; authenticated UI behind Suspense     | [0009](../adr/0009-cache-components.md)             |
| Agents      | Fixed bounded workflows over typed tools; AI drafts text only     | [0010](../adr/0010-bounded-agent-workflows.md)      |
