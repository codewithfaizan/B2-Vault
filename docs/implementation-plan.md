# Implementation Plan

Phases run in order. Each ends with lint + typecheck + tests + a status update in `IMPLEMENTATION_STATUS.md`.

| Phase | Scope                                                                                                                                                        | Exit criteria                                                                                           |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------- |
| 0     | Assessment, PRD, architecture, ADRs, threat model, test strategy                                                                                             | Decisions documented (this folder)                                                                      |
| 1     | Next.js + TS strict + ESLint/Prettier, env validation, Prisma 7 setup, embedded/Docker DB, health checks, worker skeleton, CI, Vercel config, `.env.example` | App boots locally; health checks verified; CI defined; preview deploy prepared (blocked on credentials) |
| 2     | Full Prisma schema + migration, auth, repositories/services and REST for exams, subjects, topics, prerequisites, plans, sessions, assessments (manual)       | Exam workflow works without AI; ownership, duplicates, concurrency, rollback tested                     |
| 3     | Storage adapters, upload, PDF/MD/TXT extraction, heading detection, chunking, FTS, jobs runtime, document worker                                             | Upload → search with accurate page/heading references                                                   |
| 4     | AI gateway: provider interface, Gemini (Interactions API) + Mock, task registry, policy (free-only, quotas, dedupe, consent), usage                          | Gemini callable securely; mock deterministic; error matrix tested                                       |
| 5     | Planner domain (graph, priority, scheduling, feasibility, revision), plan versions, activation, adaptation, syllabus extraction, AI explanations             | Create, review, activate and adapt plan                                                                 |
| 6     | Question generation (AI + deterministic), submission, MCQ scoring, rubric evaluation, self-evaluation, mastery EMA, regression detection                     | Complete test → feedback → measurable progress                                                          |
| 7     | Agent tools registry, bounded runner on job steps, workflows (weekly summary, remediation, notes)                                                            | Multi-step workflows with audit history                                                                 |
| 8     | UI: dashboard, exams, syllabus, documents, roadmap, study session, assessment, analytics, chat, jobs, settings                                               | Primary workflow end-to-end in browser                                                                  |
| 9     | Markdown export/import, Obsidian vault sync with conflict detection, notes versions, memory                                                                  | Exchange with a vault without corrupting notes                                                          |
| 10    | Hardening: security headers, rate limits, audit coverage, logging redaction, account export/deletion, backup runbooks                                        | No known critical issue                                                                                 |
| 11    | Release pipeline, evals dataset and runner, smoke tests, deployment options doc                                                                              | Repeatable green pipeline                                                                               |

## Initial backlog (ordered)

1. Project scaffold, strict TS, lint rules for boundaries.
2. `server/config/env.ts` + safety guards + tests.
3. Prisma 7 config, client factory, health endpoints.
4. Local DB script; vitest projects; integration harness with embedded PG.
5. CI workflow, Dockerfile, compose, vercel.json.
6. Schema + migration; auth; exams/subjects/topics; …

## Risks

| Risk                                             | Mitigation                                                                              |
| ------------------------------------------------ | --------------------------------------------------------------------------------------- |
| Gemini free-tier limits unknown or changing      | Configurable caps; controlled `AI_QUOTA_EXHAUSTED`; mock for all tests                  |
| No Docker on the dev machine                     | embedded-postgres; compose validated in CI                                              |
| Vercel Hobby cron frequency is limited           | `after()` drains on interaction plus an external scheduler option (GitHub Actions cron) |
| PDF heading detection is heuristic               | Font-size + numbering heuristics with tests; falls back to page-based sections          |
| Next 16 / Prisma 7 APIs newer than training data | Bundled docs and type definitions were read before coding                               |

## External setup required from the user

- Gemini API key from Google AI Studio (free tier, no billing account) → `GEMINI_API_KEY` in `.env.local`.
- For the preview: GitHub repository, Vercel account/project, Supabase project and bucket, separate Gemini key. Approval is needed before the first public deployment.
