# Deployment options

All options run the same code. They differ in where PostgreSQL, uploaded files and background jobs live. AI is always optional and free-tier only (ADR-0002).

|                     | 1. Local (laptop)                                              | 2. Docker Compose (home server / VPS)                                     | 3. Vercel + Supabase                          |
| ------------------- | -------------------------------------------------------------- | ------------------------------------------------------------------------- | --------------------------------------------- |
| Best for            | One learner, offline-friendly, Obsidian vault on the same disk | Always-on personal server, small group                                    | Access from anywhere without running a server |
| Database            | Embedded PostgreSQL 17 (`npm run db:local`) or any local PG    | `postgres` service (volume `pgdata`)                                      | Supabase (pooled + direct URLs)               |
| Files               | `.data/uploads`                                                | volume `uploads` shared by `web` and `worker`                             | Supabase Storage private bucket               |
| Background jobs     | `npm run worker:dev` (or `dev:all`)                            | `worker` service                                                          | `JOBS_MODE=inline` + `/api/jobs/drain` cron   |
| Obsidian vault sync | ✅ (`OBSIDIAN_VAULT_PATH`)                                     | ✅ if the vault is mounted into the container                             | ❌ — use the zip export                       |
| HTTPS               | not needed (localhost)                                         | put a reverse proxy (Caddy, Traefik) in front and set `APP_URL=https://…` | automatic                                     |
| Cost                | free                                                           | the machine                                                               | free tiers (limits apply)                     |
| Backups             | `docs/operations/backup-restore.md` § Local                    | § Docker Compose                                                          | § Vercel + Supabase                           |

## 1. Local

```bash
npm install
cp .env.example .env.local        # defaults work; AI_PROVIDER=mock
npm run db:local                  # terminal 1 — keeps PostgreSQL running
npm run dev:all                   # terminal 2 — app + worker on http://localhost:3000
```

For a faster, production-like run: `npm run build && npm start` plus `npm run worker:start`.

## 2. Docker Compose

```bash
cp .env.example .env              # set APP_URL to the URL users will open
docker compose --profile app up -d --build
```

`migrate` applies migrations before `web` and `worker` start. Release images are published to `ghcr.io/<owner>/<repo>:<version>` by the release workflow; to use one, replace `build:` with `image:` in the compose file.

On anything reachable from the internet: terminate TLS in a reverse proxy, set `APP_URL=https://…` (enables HSTS), set `ALLOWED_REGISTRATION_EMAILS`, and keep the PostgreSQL port unpublished.

## 3. Vercel + Supabase

Follow `docs/deployment/deployment-design.md` § Preview setup (the same steps apply to production with a separate Supabase project, separate keys and `APP_ENV=production`). The environment validator refuses unsafe combinations at startup: local storage on Vercel, a loopback database in a deployed environment, a missing or short `CRON_SECRET`, or `APP_URL` pointing at localhost.

Limits to know: Vercel Hobby crons run at most once a day, so background work there mostly runs right after the request that created it (`after()`), which covers interactive use; long jobs resume from checkpoints on the next drain.

## Upgrading

1. Back up (see the runbook).
2. Pull the new version / image.
3. Run migrations (`npm run db:migrate`; Compose and `build:vercel` do this automatically). Migrations are written expand → migrate → contract, so the previous version keeps working during a rolling deploy.
4. Start the new version; run `npm run test:smoke` against it.

## Rolling back

- Vercel: promote the previous deployment. Compose: start the previous image tag.
- Migrations are not rolled back automatically. Because they are backward compatible, the previous version runs on the newer schema; if a release notes a non-compatible migration, restore the pre-upgrade backup instead.

## Releasing (maintainers)

1. Bump `version` in `package.json`, commit.
2. Tag `vX.Y.Z` (must equal the package version) and push the tag.
3. `.github/workflows/release.yml` runs every gate (verify, evals, build + bundle scan, E2E, audit + secret scan), publishes the image to GHCR and creates a GitHub release with the eval report attached. A failing gate publishes nothing.
