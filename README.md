# Personal AI Workspace

A local-first personal AI workspace. The first module is an **exam preparation and learning assistant**: exams and syllabi, document ingestion with source-grounded search, deterministic study roadmaps, assessments with rubric feedback, adaptive mastery tracking, bounded agent workflows, and Markdown/Obsidian export.

- **Stack:** Next.js 16 (App Router) · TypeScript (strict) · Tailwind 4 · shadcn/ui · PostgreSQL · Prisma 7 · Zod 4 · Vitest · Playwright
- **AI:** Google Gemini Developer API, **free tier only** (`gemini-3.8-flash`), with a deterministic mock provider. No paid fallback exists.
- **Principle:** deterministic application logic, source-grounded AI reasoning, persistent knowledge, controlled agent execution, portable infrastructure.

**Full guide:** [docs/PROJECT_GUIDE.md](docs/PROJECT_GUIDE.md) covers usage, configuration, architecture, deployment and operations.

## Quick start (Windows/macOS/Linux, no Docker needed)

```bash
npm install                 # also generates the Prisma client
cp .env.example .env.local  # defaults: embedded Postgres + mock AI
npm run db:local            # terminal 1: PostgreSQL 17 on :54329 (data in .data/postgres), applies migrations
npm run dev:all             # terminal 2: Next.js (:3000) + background worker
```

Open http://localhost:3000. If port 3000 is busy, Next.js picks the next free port and prints it.

### Using Gemini (optional, free)

1. Create a key at https://aistudio.google.com/apikey (no billing account needed for the free tier).
2. In `.env.local`, set `AI_PROVIDER=gemini` and `GEMINI_API_KEY=…`.
3. In the app, accept the AI data disclosure in Settings. Free-tier content may be used by Google to improve its products, so nothing is sent before you accept.

If the key is missing or invalid, or quota is exhausted, AI features show a clear "AI unavailable" state. Everything else keeps working.

Safeguards: only free-tier Flash models on an allowlist can be used (`GEMINI_MODEL`, default `gemini-3.8-flash`). `AI_BILLING_MODE` must be `free_only`. Requests send no tools (no search grounding), use `store: false`, and are never retried against another model or provider. Local limits (`AI_*_MAX_REQUESTS_PER_*`) stay below Google's free-tier quotas. When Google reports a quota or rate limit, AI calls pause until it lifts.

To check a real key without using the app: `npm run test:ai:live` (opt-in; sends two tiny synthetic requests). `npm test` and CI never call Gemini.

### Other database options

- **Docker:** `docker compose up -d postgres`, then `DATABASE_URL=postgresql://paw:paw@localhost:54320/paw_local`. Full stack: `docker compose --profile app up --build`.
- **Existing PostgreSQL service** (e.g. the Windows installer's PG 16): create a role and database (`CREATE ROLE paw LOGIN PASSWORD '…'; CREATE DATABASE paw_local OWNER paw;`), set `DATABASE_URL`, then run `npm run db:migrate`.

## Scripts

| Script                                                           | Purpose                                                                         |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| `npm run dev` / `npm run dev:all`                                | Next.js dev server / dev server + worker                                        |
| `npm run worker:dev`                                             | Background job worker (document processing, AI jobs, agent runs)                |
| `npm run build` / `npm start`                                    | Production build / serve                                                        |
| `npm run lint` / `npm run typecheck` / `npm run format`          | Quality gates                                                                   |
| `npm test`                                                       | Unit + contract + integration tests (integration starts a throwaway PostgreSQL) |
| `npm run test:e2e`                                               | Playwright browser tests against the build (mock AI, throwaway database)        |
| `npm run test:smoke`                                             | Read-only checks of a running deployment (`SMOKE_BASE_URL=…`)                   |
| `npm run test:evals`                                             | Retrieval, grounding and syllabus-extraction evals with thresholds              |
| `npm run test:ai:live`                                           | **Opt-in** live Gemini evaluation (consumes free-tier quota)                    |
| `npm run verify`                                                 | lint + typecheck + test                                                         |
| `npm run db:local`                                               | Persistent embedded PostgreSQL for local development                            |
| `npm run db:migrate` / `db:migrate:dev` / `db:seed` / `db:reset` | Migrations, demo seed, guarded reset (local/test + loopback only)               |

## Documentation

- [Product requirements](docs/product/PRD.md) · [Implementation status](docs/IMPLEMENTATION_STATUS.md) · [Implementation plan](docs/implementation-plan.md)
- [System architecture](docs/architecture/system-architecture.md) · [Threat model](docs/architecture/threat-model.md) · [ADRs](docs/adr/)
- [Test strategy](docs/testing/test-strategy.md) · [Deployment design](docs/deployment/deployment-design.md) · [Deployment options](docs/deployment/deployment-options.md)
- [Operations runbook](docs/operations/runbook.md) · [Backup and restore](docs/operations/backup-restore.md)
