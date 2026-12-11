# ADR-0005: Local database via embedded-postgres, with Docker and native PG as alternatives

- Status: Accepted (2026-11-28)

## Context

The target machine has no Docker. A native PostgreSQL 16 service runs, but its credentials are unknown, and reusing a shared system service for throwaway tests is risky. Integration tests need a real PostgreSQL (FTS, `SKIP LOCKED`, constraints, concurrency); SQLite or PGlite would not exercise those faithfully.

## Decision

- `embedded-postgres` (PostgreSQL 17 binaries from npm) is a dev dependency.
  - `npm run db:local` starts a persistent cluster at `.data/postgres` on port 54329 with database `paw_local`.
  - Vitest integration `globalSetup` and Playwright `globalSetup` start **ephemeral** clusters on random free ports, run `prisma migrate deploy`, and destroy them afterwards.
  - Setting `TEST_DATABASE_URL` makes tests use an existing server instead (used by CI's Postgres service, if preferred).
- `docker-compose.yml` provides `postgres` (17-alpine), `web` and `worker` services for Docker hosts.
- README documents using the native service: create a `paw` role and `paw_local` database, then set `DATABASE_URL`.
- Safety: `db:reset` and the seed script refuse to run unless `APP_ENV ∈ {local, test}` and the DB host is loopback.

## Consequences

- `npm install && npm run db:local && npm run dev` works on a bare Windows machine.
  − First install downloads ~40 MB of platform binaries (optional dependency per platform).
