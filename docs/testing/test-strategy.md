# Test Strategy

## Layers

| Layer                                                                                               | Tool                       | Location            | Needs DB          | Runs in CI                                                      |
| --------------------------------------------------------------------------------------------------- | -------------------------- | ------------------- | ----------------- | --------------------------------------------------------------- |
| Unit (pure domain, parsers, policy, providers with fakes)                                           | Vitest                     | `tests/unit`        | No                | Always                                                          |
| Contract (Zod API contracts, AI task schemas against fixtures, mock-provider outputs)               | Vitest                     | `tests/contract`    | No                | Always                                                          |
| Integration (services + Prisma + real PostgreSQL, route handlers invoked directly)                  | Vitest + embedded-postgres | `tests/integration` | Ephemeral cluster | Always                                                          |
| E2E (browser workflows against `next start` + worker, mock AI)                                      | Playwright                 | `tests/e2e`         | Ephemeral cluster | Always (Chromium)                                               |
| Evals (retrieval Recall@K, citation validity, roadmap validity/feasibility, assessment consistency) | Vitest                     | `tests/evals`       | Ephemeral cluster | Always (mock / deterministic)                                   |
| Live AI (real Gemini)                                                                               | Vitest                     | `tests/evals/live`  | Optional          | **Never by default** — `RUN_LIVE_AI_TESTS=1` and a key required |

## Rules

1. No test calls Gemini unless `RUN_LIVE_AI_TESTS=1`. `GeminiProvider` unit tests inject a fake SDK client.
2. Integration tests create a fresh user per test, so ownership itself isolates data. Global truncation happens once per run.
3. Each fixed bug gets a regression test.
4. A requirement is **TESTED** only when an automated test exercises its acceptance criteria, and **VERIFIED** when it also passes in the full `npm run verify` + E2E run.
5. Fixtures live in `tests/fixtures`. PDFs are generated programmatically (`tests/fixtures/pdf-factory.ts`) so corrupt, encrypted and scanned variants are reproducible.

## E2E coverage map

`tests/e2e/primary-workflow.spec.ts` drives one learner through the whole product in a real browser (Chromium) against a production build, a throwaway PostgreSQL cluster and the mock AI provider (`tests/e2e/server.ts`, `JOBS_MODE=inline`).

| ID          | Workflow                                                   | Covered by                                                                                     |
| ----------- | ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| E2E-001     | Register, first exam                                       | `primary-workflow.spec.ts` › register, create an exam                                          |
| E2E-002     | Subjects and topics                                        | `primary-workflow.spec.ts` › build the syllabus                                                |
| E2E-003/004 | Upload and process a document                              | `primary-workflow.spec.ts` › upload study notes; search: `tests/integration/documents.test.ts` |
| E2E-005/006 | Generate roadmap; complete a task from the agenda          | `primary-workflow.spec.ts` › generate the roadmap, tick off a task                             |
| E2E-007/008 | Generate, answer and score an assessment; analytics        | `primary-workflow.spec.ts` › take an assessment, see analytics                                 |
| E2E-009/010 | AI disclosure + grounded question with sources             | `primary-workflow.spec.ts` › ask the notes                                                     |
| E2E-015     | Notes editor, Obsidian zip export                          | `primary-workflow.spec.ts` › write a note and export                                           |
| E2E-016     | Agent workflow run to a generated note                     | `primary-workflow.spec.ts` › run an agent workflow                                             |
| E2E-017     | Memory, activity log, sign-out (no stale screens), sign-in | `primary-workflow.spec.ts` › manage memory, sign out and back in                               |
| E2E-018     | Account deletion                                           | `primary-workflow.spec.ts` › delete the account                                                |
| E2E-019     | Route protection, security headers, keyboard focus         | `primary-workflow.spec.ts` › pages are protected                                               |
| E2E-011     | Worker failure and recovery                                | `tests/integration/jobs.test.ts` (crash simulated via lease expiry)                            |
| E2E-012/014 | Quota exhaustion / no Gemini credentials                   | `tests/integration/ai.test.ts`, `chat.test.ts`, `assessments.test.ts` (controlled AI states)   |
| E2E-013     | Local/preview data isolation                               | `tests/unit/config/env.test.ts`, `tests/unit/config/safety.test.ts`                            |

Run locally: `npm run build && npm run test:e2e`. If Playwright's own Chromium is not installed, `E2E_CHANNEL=chrome` (or `msedge`) uses an installed browser; `E2E_SERVER=dev` tests against `next dev` instead of the build.

## Evals

`npm run test:evals` scores the pipeline against fixed datasets in `tests/evals/datasets` and fails below thresholds; each run writes `eval-results/<suite>.json` (uploaded by CI and attached to releases).

| Suite                 | Dataset                                                     | Metrics (threshold)                                                                                                                                                                              |
| --------------------- | ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `grounded-qa`         | 4-document corpus, 15 answerable + 4 out-of-scope questions | retrieval hit@1 (0.8), recall@6 (0.95), MRR (0.85), answers grounded in the right section (0.8), out-of-scope refusals (1.0), verified citation quotes (1.0), citations from own documents (1.0) |
| `syllabus-extraction` | 3 hand-labelled syllabi                                     | subject accuracy (1.0), topic precision (0.9), topic recall (0.9)                                                                                                                                |

With the mock provider these measure the deterministic parts (retrieval, refusal, citation integrity). Live model quality is checked separately and only on request (`npm run test:ai:live`).

## Commands

`npm run test:unit`, `npm run test:contract`, `npm run test:integration`, `npm run test:evals`, `npm run test:e2e`, `npm run test:ai:live` (opt-in), `npm run verify` (format + lint + typecheck + unit + contract + integration).
