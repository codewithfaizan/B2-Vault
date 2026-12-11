# Personal AI Workspace — Project Guide

A complete guide to what this project is, how to run it, how to use it, how it is built, and how to deploy and operate it. For deeper detail, each section links to the focused documents in `docs/`.

**Repository:** https://github.com/codewithfaizan/B2-Vault · **Vercel project:** `b2-vault`

---

## Contents

1. [What it is](#1-what-it-is)
2. [Quick start (local)](#2-quick-start-local)
3. [Using the app](#3-using-the-app)
4. [AI: Mock and Gemini](#4-ai-mock-and-gemini)
5. [Configuration reference](#5-configuration-reference)
6. [Commands](#6-commands)
7. [Architecture](#7-architecture)
8. [Project layout](#8-project-layout)
9. [Development workflow](#9-development-workflow)
10. [Testing](#10-testing)
11. [Deployment (Vercel + Supabase)](#11-deployment-vercel--supabase)
12. [Releases](#12-releases)
13. [Security model](#13-security-model)
14. [Operations: backup, restore, troubleshooting](#14-operations-backup-restore-troubleshooting)
15. [Known limitations](#15-known-limitations)
16. [Further reading](#16-further-reading)

---

## 1. What it is

A personal, local-first AI study workspace. The first module is an **exam preparation and learning assistant**:

- **Exams and syllabi:** create an exam with a date, paste or extract its syllabus into a subject → topic graph.
- **Documents:** upload PDFs, DOCX, Markdown and text; they are parsed, chunked and indexed with PostgreSQL full-text search.
- **Study planning:** a deterministic planner turns the syllabus, exam date and your availability into a day-by-day roadmap and a "Today" task list.
- **Assessments:** generated quizzes (multiple-choice and short answer) with rubric feedback; results update per-topic **mastery**.
- **Analytics:** mastery, progress and weak topics over time.
- **Grounded chat:** ask questions over your own documents; answers cite their sources, and the assistant refuses when the sources don't support an answer.
- **Agent workflows:** bounded, step-by-step background runs (e.g. "make study notes for a topic") that you can watch, cancel and retry.
- **Notes and memory:** Markdown notes with version history; a small "memory" of preferences the assistant uses.
- **Obsidian:** export everything as a Markdown vault (zip, or direct sync to a local vault), and import Markdown back.
- **Your data:** full account export (zip) and permanent account deletion; an activity log of security-relevant events.

**Principles:** deterministic application logic, source-grounded AI, persistent knowledge, controlled agent execution, portable infrastructure. AI is optional — every non-AI feature works without it.

**Stack:** Next.js 16 (App Router, Cache Components) · React 19 · TypeScript (strict) · Tailwind 4 · shadcn/ui · PostgreSQL 17 · Prisma 7 · Zod 4 · Vitest · Playwright.

---

## 2. Quick start (local)

**Requirements:** Node.js 22.x and npm. No Docker needed — an embedded PostgreSQL is downloaded and run for you.

```bash
git clone https://github.com/codewithfaizan/B2-Vault.git
cd B2-Vault
npm install                 # also generates the Prisma client
cp .env.example .env.local  # defaults: embedded Postgres + mock AI + local file storage
npm run db:local            # terminal 1: PostgreSQL on :54329, data in .data/postgres; applies migrations
npm run dev:all             # terminal 2: Next.js on :3000 + background worker
```

Open http://localhost:3000 and register. Locally, registration is open unless `ALLOWED_REGISTRATION_EMAILS` is set.

**Demo data (optional):** `npm run db:seed` creates `demo@example.com` / `demo-password-123` with a sample exam. It only runs against a local database.

**Alternative databases:**

- Docker: `docker compose up -d postgres`, then `DATABASE_URL=postgresql://paw:paw@localhost:54320/paw_local`. Full stack in containers: `docker compose --profile app up --build`.
- An existing PostgreSQL server: create a role and database, set `DATABASE_URL`, run `npm run db:migrate`.

**Without the worker:** set `JOBS_MODE=inline` and run only `npm run dev`; background jobs then run right after each request.

---

## 3. Using the app

A typical first session, in the order the app guides you:

| Step | Page                      | What to do                                                                                                                                                  |
| ---- | ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | **Onboarding / Settings** | Set your name, timezone and daily study minutes.                                                                                                            |
| 2    | **Exams**                 | Create an exam (name, date). Paste the syllabus text; it is extracted into subjects and topics you can edit.                                                |
| 3    | **Documents**             | Upload study material for the exam. Each file is parsed and indexed in the background; status shows `READY` when searchable. Scanned PDFs show `NEEDS_OCR`. |
| 4    | **Study**                 | Generate the roadmap. It schedules topics up to the exam date and respects your available minutes. Regenerating creates a new plan version.                 |
| 5    | **Today**                 | Work through today's tasks; mark them done or skipped.                                                                                                      |
| 6    | **Assessments**           | Generate a quiz for a topic, answer it, submit. Short answers come back with rubric feedback; you can adjust your own score. Mastery updates.               |
| 7    | **Analytics**             | See mastery per topic, weak areas and study history.                                                                                                        |
| 8    | **Chat**                  | Ask questions about your documents. Answers carry numbered citations; "not grounded" answers are flagged. Threads can be scoped to one exam.                |
| 9    | **Agent**                 | Start a workflow (e.g. notes for a topic). Watch each step; cancel or retry; open the resulting note.                                                       |
| 10   | **Notes**                 | Edit notes in Markdown with preview (Ctrl+S saves). History lets you restore any version. Import Markdown/zip; export a zip or sync to an Obsidian vault.   |
| 11   | **Settings**              | Profile, AI consent and connection test, memory entries, activity log, account export and deletion.                                                         |

**AI consent:** before any of your content is sent to an AI provider, the app shows a one-time data disclosure. You can withdraw consent in Settings at any time; AI features then stop until you accept again.

**Obsidian vault sync (local installs only):** set `OBSIDIAN_VAULT_PATH` to your vault folder. Files are written to `<vault>/PersonalAIWorkspace/`. If you edited a file in Obsidian since the last sync, it is reported as a conflict instead of being overwritten — choose **Keep vault version** (imports your edit) or **Overwrite**.

**Account deletion:** Settings → Data. Requires your password and typing `DELETE MY ACCOUNT`. Deletes all your data and stored files permanently.

---

## 4. AI: Mock and Gemini

| `AI_PROVIDER`    | Behaviour                                                                                                  |
| ---------------- | ---------------------------------------------------------------------------------------------------------- |
| `mock` (default) | Deterministic, offline responses. Good for development, tests and demos. Chat cites the top-ranked source. |
| `gemini`         | Google Gemini Developer API, **free tier only**.                                                           |
| `disabled`       | AI features show "AI unavailable"; everything else works.                                                  |

**Switching to Gemini:**

1. Create a free key at https://aistudio.google.com/apikey (no billing account).
2. Set `AI_PROVIDER=gemini` and `GEMINI_API_KEY=…` in `.env.local` (or in Vercel's environment variables).
3. Check it: `npm run test:ai:live` (sends two tiny synthetic requests).
4. In the app, accept the AI disclosure in Settings and use **Test connection**.

**Free-tier safeguards:** only allow-listed free Flash models can be used (`gemini-3.8-flash`, `gemini-3.6-flash`, `gemini-3.5-flash-lite`); `AI_BILLING_MODE` must be `free_only`; no tools/search grounding; `store: false`; no fallback to another model or provider; local request caps stay below Google's free quotas; when Google reports a quota limit, AI pauses until it lifts. Note that free-tier content may be used by Google to improve its products — that is what the consent screen discloses.

---

## 5. Configuration reference

All settings are environment variables, validated at startup (`src/server/config/env.ts`). Locally they live in `.env.local` (never committed); on Vercel in the project's Environment Variables. The template is `.env.example`.

| Variable                                          | Default                 | Purpose                                                                                                                                            |
| ------------------------------------------------- | ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `APP_ENV`                                         | `local`                 | `local`, `test`, `preview` or `production`. Drives safety rules (registration, storage, destructive scripts).                                      |
| `APP_URL`                                         | `http://localhost:3000` | Public base URL. Must match the real origin exactly — mutations from other origins are rejected. `https://` enables HSTS.                          |
| `DATABASE_URL`                                    | embedded PG on :54329   | Runtime database URL. On Supabase: the **transaction pooler** (port 6543) with `?pgbouncer=true`.                                                  |
| `DIRECT_DATABASE_URL`                             | empty                   | Non-pooled URL used only for migrations (Supabase direct or session pooler, port 5432).                                                            |
| `DATABASE_POOL_MAX`                               | `10`                    | Connection pool size per instance.                                                                                                                 |
| `STORAGE_DRIVER`                                  | `local`                 | `local` (disk) or `supabase`. `local` is refused on Vercel.                                                                                        |
| `STORAGE_LOCAL_DIR`                               | `.data/uploads`         | Upload folder for the local driver.                                                                                                                |
| `SUPABASE_URL`                                    | —                       | Supabase project URL.                                                                                                                              |
| `SUPABASE_SERVICE_ROLE_KEY`                       | —                       | Server-only Supabase secret key (`sb_secret_…` or legacy service-role JWT).                                                                        |
| `SUPABASE_STORAGE_BUCKET`                         | `documents`             | Private bucket for uploads.                                                                                                                        |
| `AI_PROVIDER`                                     | `mock`                  | `mock`, `gemini` or `disabled`.                                                                                                                    |
| `GEMINI_API_KEY`                                  | —                       | Free AI Studio key.                                                                                                                                |
| `GEMINI_MODEL`                                    | `gemini-3.8-flash`      | Must be on the free-tier allowlist.                                                                                                                |
| `AI_BILLING_MODE`                                 | `free_only`             | Any other value disables AI.                                                                                                                       |
| `AI_REQUEST_TIMEOUT_MS`                           | `60000`                 | Per-request timeout.                                                                                                                               |
| `AI_PROJECT_MAX_REQUESTS_PER_MINUTE` / `_PER_DAY` | `8` / `200`             | App-wide AI caps.                                                                                                                                  |
| `AI_USER_MAX_REQUESTS_PER_MINUTE` / `_PER_DAY`    | `5` / `150`             | Per-user AI caps.                                                                                                                                  |
| `AI_MAX_INPUT_CHARS`                              | `60000`                 | Maximum prompt size.                                                                                                                               |
| `MOCK_AI_SCENARIO`                                | `normal`                | Simulate failures with the mock: `quota_exhausted`, `rate_limited`, `invalid_key`, `unavailable`, `timeout`, `malformed_json`, `invalid_response`. |
| `JOBS_MODE`                                       | `worker`                | `worker` (separate process polls the queue) or `inline` (runs after each request; use on Vercel).                                                  |
| `CRON_SECRET`                                     | —                       | Required when deployed (≥16 chars). Protects `/api/jobs/drain`.                                                                                    |
| `UPLOAD_MAX_BYTES`                                | `26214400`              | 25 MB upload limit.                                                                                                                                |
| `ALLOWED_REGISTRATION_EMAILS`                     | empty                   | Comma-separated. When deployed, **only** these emails can register; empty means registration is closed.                                            |
| `OBSIDIAN_VAULT_PATH`                             | empty                   | Absolute vault path for direct sync (local/test only).                                                                                             |
| `LOG_LEVEL`                                       | `info`                  | `debug`, `info`, `warn`, `error`, `silent`.                                                                                                        |

---

## 6. Commands

| Command                                                 | What it does                                                                                           |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `npm run db:local`                                      | Start embedded PostgreSQL (:54329) and apply migrations.                                               |
| `npm run dev` / `npm run dev:all`                       | Next.js dev server / dev server + worker.                                                              |
| `npm run build` / `npm start`                           | Production build / serve it.                                                                           |
| `npm run worker:start`                                  | Run the background job worker.                                                                         |
| `npm run db:migrate`                                    | Apply pending migrations (`prisma migrate deploy`).                                                    |
| `npm run db:migrate:dev`                                | Create a new migration after editing `prisma/schema.prisma`.                                           |
| `npm run db:seed`                                       | Load demo data (local only).                                                                           |
| `npm run db:reset`                                      | Drop and recreate the local database (refuses non-local databases).                                    |
| `npm run db:studio`                                     | Browse the database in Prisma Studio.                                                                  |
| `npm run verify`                                        | Format check, lint, typecheck, unit + contract + integration tests. Run before every commit.           |
| `npm test`                                              | Unit + contract + integration tests.                                                                   |
| `npm run test:evals`                                    | AI quality evals (retrieval, grounding, syllabus extraction) against the mock; writes `eval-results/`. |
| `npm run test:e2e`                                      | Playwright end-to-end tests (starts its own server and database).                                      |
| `npm run test:ai:live`                                  | Opt-in check against the real Gemini API.                                                              |
| `npm run test:smoke -- <url>`                           | Smoke-test a running deployment (health, auth guards, CSRF, headers).                                  |
| `npm run format` / `npm run lint` / `npm run typecheck` | Individual checks.                                                                                     |

---

## 7. Architecture

A **modular monolith**: one Next.js app with clear internal modules, one PostgreSQL database, and an optional worker process — no microservices, no extra infrastructure.

```
Browser (React client views)
   │  fetch JSON  (same-origin, session cookie)
   ▼
Next.js route handlers  src/app/api/**        ← authedRoute/publicRoute: Zod validation,
   │                                             CSRF origin check, session, error envelope
   ▼
Domain services        src/server/modules/**  ← business rules, ownership checks, audit log
   │            │                │
   ▼            ▼                ▼
PostgreSQL   Storage port     AI port (mock | gemini)
(Prisma)     (local | Supabase)   │
   ▲                              └─ policy: allowlist, quotas, consent, timeouts
   │
Job queue (Postgres table) ◄── worker process (JOBS_MODE=worker) or after() drain (inline)
```

Key decisions (see `docs/adr/`):

| ADR  | Decision                                                                    |
| ---- | --------------------------------------------------------------------------- |
| 0001 | Modular monolith.                                                           |
| 0002 | Gemini free tier only, never paid fallback.                                 |
| 0003 | PostgreSQL full-text search for retrieval (no vector DB).                   |
| 0004 | Job queue in Postgres (`FOR UPDATE SKIP LOCKED`), not a separate broker.    |
| 0005 | Embedded PostgreSQL for local dev and tests.                                |
| 0006 | First-party session auth (hashed passwords, DB sessions, HttpOnly cookies). |
| 0007 | Deterministic planner — AI never decides the schedule.                      |
| 0008 | Storage behind an adapter (local disk / Supabase).                          |
| 0009 | Next.js Cache Components.                                                   |
| 0010 | Bounded agent workflows: fixed step lists, budgets, cancellation.           |
| 0011 | Obsidian exchange: deterministic export, hash-based conflict detection.     |

**Request contracts** live in `src/contracts/` (Zod schemas shared by routes, the client and tests). Errors always come back as `{ error: { code, message, details, requestId } }`.

---

## 8. Project layout

```
src/
  app/                 Next.js App Router
    (auth)/            login, register
    (app)/             signed-in pages: dashboard, onboarding, exams, documents, study, today,
                       assessments, analytics, chat, agent, notes, settings  (page.tsx + view.tsx)
    api/               JSON route handlers
  components/          UI (shadcn/ui primitives in components/ui, app shell in components/app)
  contracts/           Zod request/response schemas
  hooks/ lib/          client helpers (useApi, useMutation, api client, consent)
  server/
    config/            env validation and safety guards
    auth/              passwords, sessions, registration
    http/              route wrappers, errors, rate limiting
    db/                Prisma client
    domain/            pure logic (planner, mastery, text, dates, obsidian rendering)
    modules/           services per feature (exams, documents, retrieval, chat, agent, notes, …)
    ai/                provider port, Gemini + mock, policy, prompts
    jobs/              queue, handlers, drain scheduling
    storage/           storage adapters
    observability/     logging, audit
worker/index.ts        background worker entry
prisma/                schema, migrations, seed
tests/                 unit, contract, integration, evals, e2e, live
infra/scripts/         local DB, reset, smoke test, secret scan
docs/                  PRD, architecture, ADRs, deployment, operations, testing, status
```

---

## 9. Development workflow

1. Start the database and app (`npm run db:local`, `npm run dev:all`).
2. **Schema changes:** edit `prisma/schema.prisma` → `npm run db:migrate:dev -- --name <change>` → commit the generated migration.
3. **New API endpoint:** define input/output in `src/contracts/`, put the logic in a service under `src/server/modules/<feature>/`, expose it with `authedRoute(...)` in `src/app/api/...`, add an integration test.
4. **New page:** `src/app/(app)/<name>/page.tsx` (metadata + server shell) and `view.tsx` (client view using `useApi`/`useMutation`); add it to `src/components/app/nav.tsx`.
5. **Next.js 16 note:** this version differs from older Next.js — check `node_modules/next/dist/docs/` before using an unfamiliar API (see `AGENTS.md`).
6. Run `npm run verify` before committing. CI runs the same checks plus E2E, evals, a Docker build and security scans.

---

## 10. Testing

| Suite       | Location            | Covers                                                                                                                                                                |
| ----------- | ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Unit        | `tests/unit`        | Pure domain logic, config, headers, rendering.                                                                                                                        |
| Contract    | `tests/contract`    | Zod schemas and API shapes.                                                                                                                                           |
| Integration | `tests/integration` | Real route handlers against a real (embedded) PostgreSQL: auth, ownership, CSRF, jobs, notes, account, etc.                                                           |
| Evals       | `tests/evals`       | Retrieval hit@1/recall/MRR, grounded answers, refusals, citation validity, syllabus extraction — with thresholds.                                                     |
| E2E         | `tests/e2e`         | Full browser journey: register → exam → upload → roadmap → assessment → chat → notes → agent → sign out → delete account; plus route protection and security headers. |
| Live        | `tests/live`        | Opt-in real Gemini calls. Never run in CI.                                                                                                                            |

E2E uses Playwright's Chromium. If it's outdated, run `npx playwright install chromium`, or use installed Chrome: `E2E_CHANNEL=chrome npm run test:e2e`.

Details: `docs/testing/test-strategy.md`.

---

## 11. Deployment (Vercel + Supabase)

The hosted setup is Vercel (app) + Supabase (PostgreSQL and file storage), both on free tiers.

### Current state of `b2-vault`

- Vercel project `b2-vault` is created and connected to the GitHub repo; every push to `main` deploys to production.
- Supabase storage bucket `documents` (private) exists.
- Production variables set: `APP_ENV=production`, `APP_URL`, `STORAGE_DRIVER=supabase`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_STORAGE_BUCKET`, `AI_PROVIDER=mock`, `AI_BILLING_MODE=free_only`, `JOBS_MODE=inline`, `CRON_SECRET`, `ALLOWED_REGISTRATION_EMAILS` (two allowed emails), `NEXT_TELEMETRY_DISABLED`.
- **Still needed:** `DATABASE_URL` and `DIRECT_DATABASE_URL` (see below).

### Setting it up from scratch

1. **Supabase:** create a project. In **Storage**, create a private bucket `documents`. From **Connect**, copy:
   - Transaction pooler URL (port 6543) → `DATABASE_URL`, append `?pgbouncer=true`.
   - Direct or session pooler URL (port 5432) → `DIRECT_DATABASE_URL`.
   - From **Project Settings → API Keys**, the secret key → `SUPABASE_SERVICE_ROLE_KEY`.
2. **Vercel:** import the GitHub repo (or `vercel project create` + `vercel git connect`). Framework: Next.js. The build command comes from `vercel.json` (`npm run build:vercel`: generate Prisma client, apply migrations, build).
3. **Environment variables:** add everything from §5 for the Production environment — at minimum `APP_ENV`, `APP_URL`, both database URLs, the four Supabase/storage variables, `JOBS_MODE=inline`, `CRON_SECRET`, `ALLOWED_REGISTRATION_EMAILS`, `AI_PROVIDER`.
   ```bash
   printf '%s' 'value' | vercel env add NAME production --sensitive
   ```
4. **Deploy:** push to `main` (or `vercel --prod`). Then set `APP_URL` to the exact production domain if it differs, and redeploy.
5. **Check it:** `npm run test:smoke -- https://<your-domain>`.
6. **Cron:** `vercel.json` schedules `/api/jobs/drain` daily at 04:00 UTC as a safety net; normal jobs run inline after each request.

More options (Docker, a VPS, Railway/Fly): `docs/deployment/deployment-options.md`. Full design: `docs/deployment/deployment-design.md`.

### Changing secrets

Rotate a key by creating the new one at the provider, updating it with `vercel env add NAME production --force`, redeploying, then revoking the old one.

---

## 12. Releases

1. Make sure `main` is green in CI.
2. Bump `version` in `package.json` and commit.
3. Tag and push: `git tag v1.2.3 && git push origin v1.2.3` (the tag must equal the package version).
4. `.github/workflows/release.yml` then runs verify + evals, E2E, security scans, builds and pushes a Docker image to GHCR, and creates a GitHub Release with the eval scores.

---

## 13. Security model

- **Auth:** scrypt-hashed passwords, database sessions, HttpOnly + Secure + SameSite cookies; sessions revoked on logout and account deletion.
- **Registration:** closed in deployed environments except for `ALLOWED_REGISTRATION_EMAILS`.
- **CSRF:** every mutating request must come from `APP_URL`'s origin.
- **Authorization:** every query is scoped to the signed-in user; other users' IDs return 404.
- **Rate limits:** login attempts, uploads, imports/exports, agent runs, assessments, account export/deletion attempts (429 with `Retry-After`).
- **Headers:** strict CSP, HSTS on https, COOP/CORP, `X-Frame-Options: DENY`, `nosniff`, restrictive Permissions-Policy.
- **Uploads:** size and type limits, content sniffing, private storage, unguessable keys.
- **AI:** explicit consent, free-tier allowlist, quotas, prompt-injection-aware prompts, citations verified against your own documents.
- **Audit log:** security-relevant events stored without content (Settings → Activity).
- **Secrets:** never committed; `infra/scripts/scan-secrets.ts` runs in CI. Only `.env.example` is tracked.

Threats and mitigations: `docs/architecture/threat-model.md`.

---

## 14. Operations: backup, restore, troubleshooting

**Backups:** Supabase takes daily database backups on its plans; for your own copies use `pg_dump` against `DIRECT_DATABASE_URL`. Users can also download their own full export from Settings. Procedures: `docs/operations/backup-restore.md`.

**Health:** `GET /api/health` reports database, storage and AI status.

**Common problems:**

| Symptom                                           | Likely cause / fix                                                                                                      |
| ------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| "Registration is not open for this email address" | Email not in `ALLOWED_REGISTRATION_EMAILS` (deployed) — add it and redeploy.                                            |
| Every form submit fails with 403                  | `APP_URL` doesn't match the domain you are using.                                                                       |
| App fails at startup with a config error          | A required variable is missing or invalid; the error names it.                                                          |
| Documents stuck in `PROCESSING`                   | Worker not running (`JOBS_MODE=worker`) — start `npm run worker:start` or use `inline`. Jobs page lets you retry.       |
| Document shows `NEEDS_OCR`                        | Scanned PDF with no text layer; upload a text PDF or Markdown instead.                                                  |
| "AI unavailable"                                  | `AI_PROVIDER=disabled`, missing/invalid key, consent withdrawn, or quota reached — see Settings → AI → Test connection. |
| Vault sync says "not configured"                  | `OBSIDIAN_VAULT_PATH` unset, or running on Vercel (use zip export).                                                     |
| Build fails on Vercel at `prisma migrate deploy`  | `DIRECT_DATABASE_URL` missing or wrong (must be port 5432, not the 6543 pooler).                                        |
| Embedded DB won't start locally                   | Port 54329 in use, or a stale process — stop it and rerun `npm run db:local`.                                           |

Incident steps and log queries: `docs/operations/runbook.md`.

---

## 15. Known limitations

- No OCR for scanned PDFs.
- No malware scanning of uploads.
- No multi-factor authentication.
- Obsidian direct vault sync works only on local installs; hosted users use zip export/import.
- Retrieval is keyword (full-text) based, not semantic embeddings.
- Single-user focus: no sharing or collaboration between accounts.

---

## 16. Further reading

| Document                                   | Topic                                                |
| ------------------------------------------ | ---------------------------------------------------- |
| `README.md`                                | Short overview and quick start.                      |
| `docs/product/PRD.md`                      | Product requirements (FR-xxx).                       |
| `docs/implementation-plan.md`              | Phase-by-phase plan.                                 |
| `docs/IMPLEMENTATION_STATUS.md`            | What is built and tested, per phase and requirement. |
| `docs/architecture/system-architecture.md` | Detailed architecture.                               |
| `docs/architecture/threat-model.md`        | Security threats and mitigations.                    |
| `docs/adr/`                                | Architecture decision records 0001–0011.             |
| `docs/deployment/`                         | Deployment design and alternatives.                  |
| `docs/operations/`                         | Runbook, backup and restore.                         |
| `docs/testing/test-strategy.md`            | Test suites and coverage.                            |
