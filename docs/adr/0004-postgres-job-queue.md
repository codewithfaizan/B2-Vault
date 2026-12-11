# ADR-0004: PostgreSQL-backed job queue with a worker locally and bounded drains on serverless

- Status: Accepted (2026-11-28)

## Context

Document processing, AI generation and agent workflows are long-running. Requirements: persistent job ID, status, retries, idempotency, timestamps, error record, checkpoints, cancellation, and no in-memory queues or unawaited promises in serverless routes. Vercel Queues exists (`@vercel/queue` 0.11) but adds a provider dependency, and its plan availability must be verified before relying on it.

## Decision

- `AgentJob` + `AgentJobStep` tables are the single source of truth.
- Claiming: `UPDATE "AgentJob" SET status='RUNNING', "lockedUntil"=now()+lease … WHERE id = (SELECT id … WHERE (status='QUEUED' AND "runAfter"<=now()) OR (status='RUNNING' AND "lockedUntil"<now()) ORDER BY "runAfter" FOR UPDATE SKIP LOCKED LIMIT 1) RETURNING *`.
- Handlers are ordered named steps. A completed step writes an `AgentJobStep` row and checkpoint, and is skipped on retry. Heartbeats extend the lease.
- Retry: exponential backoff (`2^attempt × 5s`, capped), `maxAttempts` default 3. Non-retryable errors (validation, permission, not found) fail immediately.
- Cancellation: `cancelRequestedAt` is checked before each step → `CANCELLED`.
- Local: `worker/index.ts` polls (1 s idle backoff up to 5 s) and handles SIGINT/SIGTERM gracefully.
- Serverless preview: `JOBS_MODE=inline` makes route handlers call `after(() => drain({ budgetMs }))`. A durable fallback `POST /api/jobs/drain` (protected by `CRON_SECRET`) is triggered by a scheduler. Because state lives in Postgres, a killed invocation only delays work; the lease expires and another drain resumes it.
- A `JobQueue` interface allows a Vercel Queues adapter later (enqueue → topic message carrying the job ID; consumer → `runJob(id)`).

## Consequences

- Works everywhere Postgres works; no Redis; exactly-once _effects_ via idempotency keys and step checkpoints (delivery is at-least-once).
  − Polling adds small idle DB load (acceptable at personal scale). Serverless throughput is bounded by drain frequency.
