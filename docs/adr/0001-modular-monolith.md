# ADR-0001: Single-package modular monolith

- Status: Accepted (2026-11-28)

## Context

The product needs a web app, REST API and a background worker sharing domain logic. The suggested layout used `apps/*` and `packages/*` workspaces. The team is one developer plus an AI agent; there is no independent deployment of packages.

## Decision

Use one npm package. Next.js serves UI and API; `worker/index.ts` (run with `tsx`) imports the same `src/server/**` modules. Boundaries are directories (`server/domain`, `server/modules/*`, `server/ai`, `server/storage`, `server/jobs`) with ESLint `no-restricted-imports` rules:

- `components/` and `lib/` cannot import `@/server/*`.
- `server/domain/` cannot import Prisma, AI, storage or jobs.

## Consequences

- One lockfile, one tsconfig, no build step for internal packages, simple Docker image.
- Module boundaries can be lifted into workspaces later without code changes (path aliases stay).
  − Boundaries depend on lint discipline rather than package manifests.
