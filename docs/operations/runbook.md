# Operations runbook

Quick reference for the situations an operator of this app is likely to meet. Logs are JSON lines with a `requestId`; every error shown to a user includes the same id as "Reference".

## Health

- `GET /api/health` — liveness (process up).
- `GET /api/health/ready` — config, database and storage checks; `503` with per-check status when something is down.
- `SMOKE_BASE_URL=https://… npm run test:smoke` — read-only checks of a deployment (health, headers, auth, CSRF, drain endpoint).

## AI unavailable

The app keeps working without AI; users see "AI is unavailable" with the reason.

| Symptom (`/api/ai/status` state)  | Cause                                         | Action                                                                                |
| --------------------------------- | --------------------------------------------- | ------------------------------------------------------------------------------------- |
| `quota_exhausted`                 | Free daily quota used (app caps or Google's)  | Wait for the rolling 24 h window; lower `AI_*_PER_DAY` if Google's quota is hit first |
| `rate_limited` / `retryAfter` set | Per-minute limit or provider cooldown         | Nothing; it clears itself                                                             |
| `not_configured`                  | `AI_PROVIDER=gemini` without `GEMINI_API_KEY` | Add the key, restart/redeploy                                                         |
| `policy_violation`                | `AI_BILLING_MODE` other than `free_only`      | Set `free_only` (paid use is deliberately unsupported)                                |
| `AI_INVALID_KEY` errors           | Key revoked/rotated                           | Rotate (below)                                                                        |

## Rotating secrets

- **Gemini key:** create a new key in Google AI Studio, update `GEMINI_API_KEY` (`.env.local` or `vercel env`), redeploy, then delete the old key.
- **Supabase service-role key:** roll it in Supabase, update `SUPABASE_SERVICE_ROLE_KEY`, redeploy.
- **`CRON_SECRET`:** update in Vercel and in any external scheduler at the same time.
- **Sessions:** to sign everyone out, `DELETE FROM "Session";` (users simply sign in again).

## Background jobs

- Worker mode: `npm run worker:start` (or the `worker` compose service). Serverless: jobs run right after the triggering request and via `/api/jobs/drain` (Vercel Cron / `preview-drain.yml`).
- Stuck in `QUEUED`: check the worker is running, or call the drain endpoint with `Authorization: Bearer $CRON_SECRET`.
- Stuck in `RUNNING` after a crash: nothing to do — the lease expires and the job resumes from its last checkpoint.
- Users can cancel and retry their own jobs under **Agent & jobs**.

## Rate limits

Per-user limits (`src/server/http/rate-limit.ts`) answer `429` with `Retry-After`. Sign-in has its own per-email throttle (10 failures / 15 min). Limits are counted from the audit log, so they survive restarts.

## Account requests

- Data export: the user downloads it under **Settings → Your data** (rate-limited to 5/hour).
- Deletion: the user deletes the account themselves (password + typed confirmation). If stored files could not be removed, the log line `account deletion: stored file not removed` lists the document ids; delete `<userId>/<documentId>` from storage manually.

## Backups

See `backup-restore.md`.
