# Repository Assessment (Phase 0)

Date: 2026-11-28

## Starting state

| Item                                | Finding                                                                                                             |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Working directory                   | `C:\Code\B2` — empty, not a Git repository. Greenfield.                                                             |
| Existing code / conventions / tests | None.                                                                                                               |
| Existing env files                  | None.                                                                                                               |
| Git history                         | None. Repository initialised on branch `main` during Phase 1.                                                       |
| OS                                  | Windows 11 (native shell: PowerShell / Git Bash). WSL2 Ubuntu installed but stopped.                                |
| Node / npm / pnpm                   | Node 22.23.2, npm 10.9.8, pnpm 11.2.2                                                                               |
| Docker                              | **Not installed** (no Docker Desktop, no Docker in WSL).                                                            |
| PostgreSQL                          | Native Windows service `postgresql-x64-16` running on port 5432 (credentials unknown to the agent and not guessed). |

## Consequences for the design

1. **No Docker locally.** `docker-compose.yml` and a `Dockerfile` are still delivered (portability requirement), but cannot be exercised on this machine. They are validated in CI instead.
2. **Database for local development and tests** uses [`embedded-postgres`](https://www.npmjs.com/package/embedded-postgres) — real PostgreSQL 17 binaries distributed through npm. This needs no admin rights, no Docker and no knowledge of the native service's password. See [ADR-0005](../adr/0005-local-database-strategy.md).
   - `npm run db:local` runs a persistent local cluster on port `54329` (data in `.data/postgres`).
   - Integration and E2E tests start their own throwaway clusters on random ports.
   - Users with Docker or the native PG16 service can point `DATABASE_URL` at those instead.
3. **Package manager:** npm (matches the requested scripts; lockfile committed).

## Verified dependency versions (npm registry, 2026-11-28)

| Package                                      | Version         | Note                                                                                    |
| -------------------------------------------- | --------------- | --------------------------------------------------------------------------------------- |
| next                                         | 16.4.6          | App Router, Turbopack, `cacheComponents` enabled by default in new apps                 |
| react / react-dom                            | 19.3.0          |                                                                                         |
| typescript                                   | 5.x             | TS 7 is `latest` on npm, but `typescript-eslint` supports `<6.1`, so 5.x is used        |
| prisma / @prisma/client / @prisma/adapter-pg | 7.10.1          | npm `latest` tag points at `8.0.0-rc.36` (a release candidate); pinned to stable 7.10.1 |
| @google/genai                                | 3.6.1           | Interactions API (`ai.interactions.create`)                                             |
| zod                                          | 4.6.x           | `z.toJSONSchema` used for Gemini structured output                                      |
| vitest                                       | 5.1.x           | requires `@types/node` ≥ 22                                                             |
| @playwright/test                             | 1.65.x          |                                                                                         |
| tailwindcss                                  | 4.3.x           |                                                                                         |
| unpdf                                        | 2.2.x           | PDF.js serverless build; per-item font sizes, page inspection                           |
| embedded-postgres                            | 17.12.0-beta.19 | package uses `-beta` suffix for all releases; PG 17 matches Supabase                    |

## Verified Gemini facts (official docs, 2026-11-28)

The `ai.google.dev/gemini-api/docs/*` pages now redirect to `aistudio.google.com/docs/*`.

- `gemini-3.8-flash` exists, is marked **Stable**, and its free tier is **"Free of charge"** for input and output. **No model substitution was needed.**
- Free-tier content is **"Used to improve our products: Yes"** (paid tier: No) → first-use data disclosure is mandatory.
- Grounding with Google Search on the free tier: **"Not available"** → not used.
- Paid-tier pricing for `gemini-3.8-flash` increases on 2027-01-01. This does not affect free-tier use, but it shows the price list changes over time. The model allowlist is therefore configuration, not code.
- Free-tier RPM/TPM/RPD values for Flash models are **not published on the docs page** (they are shown per project in AI Studio). Quotas are therefore configurable, with conservative defaults.
- The **Interactions API is GA** ("as of June 2026") and recommended for new projects; `generateContent` is "legacy but fully supported".
- Interactions are **stored server-side by default** (free tier: 1 day). The provider sends `store: false`.
- Requires `@google/genai` ≥ 2.3.0 (we use 3.6.1).
