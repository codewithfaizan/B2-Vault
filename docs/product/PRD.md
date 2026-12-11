# Product Requirements — Personal AI Workspace (MVP: Exam Preparation)

## 1. Vision

A local-first personal AI workspace. The first module is an **exam preparation and personal learning assistant**. Knowledge, plans and progress are stored in the user's own PostgreSQL database and can be exported to Markdown or Obsidian. AI is used where it adds value (explanation, extraction, question generation, rubric evaluation, grounded Q&A). AI is never the authority for scheduling, scoring of objective questions, or business rules.

Later modules (career, interview prep, projects, daily planning, research) plug into the same platform: identity, documents, retrieval, AI gateway, jobs, agent tools, notes and memory.

## 2. Users

Single primary persona: **a self-directed learner preparing for a dated exam**. They have a syllabus, textbooks and past papers, and limited daily study time. They use the app on their own machine, and optionally through a private cloud preview.

## 3. Principles

1. Deterministic application logic; AI output is advisory and always validated.
2. Source-grounded AI: every AI answer about the learner's material cites the chunks it used, and invalid citations are removed.
3. Every non-AI workflow still works when AI is unavailable (no key, quota exhausted, provider down).
4. Free-tier only: no paid model, no paid tool, no automatic fallback to another provider.
5. Private by default: no document leaves the machine without an explicit, user-initiated action after an informed consent.

## 4. Functional requirements

Status of each requirement is tracked in [IMPLEMENTATION_STATUS.md](../IMPLEMENTATION_STATUS.md).

| ID     | Requirement                                                                                 | Acceptance test (summary)                                                                                                                                                                                                       |
| ------ | ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| FR-001 | User can create, edit, archive and delete an exam with a target date.                       | Creating an exam with a name and future date persists it; a past date is rejected at creation; duplicate names for the same user are rejected; another user cannot read or modify it.                                           |
| FR-002 | User can upload syllabus documents and study material (PDF, Markdown, TXT).                 | Valid files are stored and queued; invalid MIME, oversized and empty files are rejected with specific errors; duplicate content is detected.                                                                                    |
| FR-003 | System can extract syllabus topics from a syllabus document, for user review before import. | A Markdown/TXT/PDF syllabus with headings and numbered lists produces a topic tree; nothing is written until the user confirms; optional AI extraction output is validated and every topic maps to a subject.                   |
| FR-004 | System can generate a study roadmap.                                                        | Given topics, prerequisites, availability and a target date, the planner produces dated tasks that respect prerequisites and daily capacity, reports feasibility, schedules revision, and is deterministic for identical input. |
| FR-005 | User can complete and track study sessions and roadmap tasks.                               | Starting and completing a session records its duration; completing a task updates progress; double completion is idempotent.                                                                                                    |
| FR-006 | User can complete assessments.                                                              | An assessment can be generated (AI or deterministic fallback), answered and submitted; MCQ is scored deterministically; descriptive answers are rubric-evaluated (AI) or self-assessed; duplicate submission is rejected.       |
| FR-007 | System adapts study recommendations to performance.                                         | After falling behind, mastery change or a changed exam date, adaptation creates a new immutable plan version; weak topics get remediation tasks.                                                                                |
| FR-008 | AI answers include verifiable source references.                                            | Grounded answers reference only retrieved chunks; citations resolve to a document, page and chunk; invalid citation markers are removed and flagged.                                                                            |
| FR-009 | User can manage subjects, topics (hierarchical) and topic prerequisites.                    | CRUD works; circular prerequisites are rejected with the cycle path; self-prerequisites are rejected.                                                                                                                           |
| FR-010 | Documents are processed into searchable chunks preserving source location.                  | PDFs keep page numbers and headings; corrupt, encrypted and scanned PDFs end in explicit `FAILED`, `ENCRYPTED` and `NEEDS_OCR` states; reprocessing replaces chunks atomically.                                                 |
| FR-011 | User can search uploaded knowledge.                                                         | Full-text search returns ranked fragments with document, page and heading, filtered by exam, document or kind, and scoped to the user.                                                                                          |
| FR-012 | Roadmaps are versioned immutably; user can review and activate a version.                   | Each generation creates a numbered version; identical regeneration is de-duplicated; activating a version supersedes the previous active one.                                                                                   |
| FR-013 | Mastery and weak areas are tracked per topic with history.                                  | Assessment results update mastery by a defined rule; history records every change; regressions are detected.                                                                                                                    |
| FR-014 | User can review learning analytics and weekly progress.                                     | Dashboard shows today's tasks, completion, study time, weak topics and assessment trend from persisted data only; a weekly summary can be generated.                                                                            |
| FR-015 | Gemini (free tier) is the AI provider, with a mock provider for development and tests.      | Gemini calls run server-side only; the mock is deterministic; a consent disclosure must be accepted before personal content is sent.                                                                                            |
| FR-016 | AI usage is bounded and accounted.                                                          | Per-user and project-level request quotas, per-operation token limits, deduplication, rate limiting and a free-tier model allowlist; quota exhaustion yields a controlled `AI_QUOTA_EXHAUSTED` state.                           |
| FR-017 | Long-running work runs as persistent background jobs.                                       | Jobs have ID, status, attempts, idempotency key, timestamps, error and step checkpoints; failed jobs retry with backoff; crashed jobs are recovered after lease expiry; cancellation works.                                     |
| FR-018 | Agent workflows run multi-step tasks using bounded tools.                                   | Each tool has input/output schemas, permission check, timeout and audit; step limits prevent loops; execution history is visible.                                                                                               |
| FR-019 | Notes, roadmaps and weekly summaries export to Markdown/Obsidian.                           | Export has YAML frontmatter and valid wikilinks; vault sync never overwrites manually edited files (conflict detected).                                                                                                         |
| FR-020 | Markdown notes (e.g. an Obsidian vault) can be imported.                                    | Imported notes become searchable documents; frontmatter and wikilinks are parsed.                                                                                                                                               |
| FR-021 | User-editable memory categories.                                                            | Preferences, learning profile, learning history, project context and agent history can be viewed and edited.                                                                                                                    |
| FR-022 | Authentication and resource ownership.                                                      | Unauthenticated requests are rejected; every resource is scoped to its owner; cross-user access returns 404.                                                                                                                    |
| FR-023 | Account data export and deletion.                                                           | User can download their data and permanently delete the account including stored files.                                                                                                                                         |
| FR-024 | Health checks and environment validation.                                                   | `/api/health` and `/api/health/ready` report status; invalid configuration fails fast with a readable message.                                                                                                                  |
| FR-025 | Security-relevant actions are audited.                                                      | Login, failed login, deletion, AI consent and agent tool calls create audit events without sensitive content.                                                                                                                   |
| FR-026 | Local and preview environments are isolated.                                                | Separate databases, storage and credentials; destructive scripts refuse to run against non-local databases.                                                                                                                     |

## 5. Non-functional requirements

| ID      | Requirement                                                                                           |
| ------- | ----------------------------------------------------------------------------------------------------- |
| NFR-001 | TypeScript strict mode; Zod validation at every system boundary (HTTP, AI output, env, job payloads). |
| NFR-002 | API keys never reach browser code; no `NEXT_PUBLIC_` secrets.                                         |
| NFR-003 | Logs never contain API keys, raw prompts, document text or learner answers.                           |
| NFR-004 | Ordinary CI never consumes Gemini quota; live AI tests are opt-in (`RUN_LIVE_AI_TESTS=1`).            |
| NFR-005 | Personal scale: up to ~2,000 documents / 200k chunks per user with sub-second search.                 |
| NFR-006 | A serverless invocation never relies on an unawaited promise; long work is persisted and resumable.   |
| NFR-007 | Portable: no provider SDK in domain code; adapters for DB, storage, jobs and AI.                      |

## 6. Out of scope for the MVP

OCR, vector embeddings, multi-tenant organisations, real-time collaboration, mobile apps, paid AI tiers, and Hermes agent runtime (adapter-ready, not integrated).
