# Deployment Design

## Environments

|              | Local                                  | Test (CI / local test runs)         | Preview (cloud)                                    |
| ------------ | -------------------------------------- | ----------------------------------- | -------------------------------------------------- |
| `APP_ENV`    | `local`                                | `test`                              | `preview`                                          |
| App          | `next dev` / `next start`              | `next start` (E2E)                  | Vercel (Git-based deployments)                     |
| Worker       | `npm run worker:dev`                   | `JOBS_MODE=inline` (E2E server)     | `JOBS_MODE=inline` drains + `/api/jobs/drain` cron |
| Database     | embedded PG `:54329` / Docker / native | ephemeral embedded PG (random port) | Supabase project `paw-preview`                     |
| Storage      | `.data/uploads`                        | temp dir                            | Supabase Storage private bucket `documents`        |
| AI           | Gemini key of the user (or mock)       | **mock only**                       | separate Gemini key (or mock)                      |
| Registration | open                                   | open                                | `ALLOWED_REGISTRATION_EMAILS` only                 |

No credential is shared between columns. `.env*` files are git-ignored except `.env.example`.

## Preview setup (requires the user's accounts — not performed automatically)

1. Supabase: create a project. Copy the **pooled** connection string (port 6543, `?pgbouncer=true`) to `DATABASE_URL` and the **direct** string (port 5432) to `DIRECT_DATABASE_URL`. Create a private bucket `documents`. Copy the service-role key to `SUPABASE_SERVICE_ROLE_KEY` (server env only).
2. Vercel: import the GitHub repo. Framework Next.js. Build command `npm run build:vercel` (generates the Prisma client, runs `prisma migrate deploy` against `DIRECT_DATABASE_URL`, then `next build`). Set env vars for the **Preview** environment only (see `.env.example`, section "Preview").
3. Set `CRON_SECRET`. The `vercel.json` cron calls `/api/jobs/drain` (cron frequency depends on the Vercel plan — see `docs/deployment/deployment-options.md`). Interactive use is covered by `after()` drains.
4. Protect the deployment (Vercel Deployment Protection) or rely on the registration allowlist.
5. GitHub Actions `preview-smoke.yml` runs smoke tests on `deployment_status` success events against the preview URL.

## Migrations

- Local: `npm run db:migrate:dev` (creates migrations), `npm run db:migrate` (deploy).
- Preview: `prisma migrate deploy` during the Vercel build. Migrations must be backward compatible with the previous deployment (expand → migrate → contract).

## Backups

See `docs/operations/backup-restore.md` and `docs/operations/runbook.md`.
