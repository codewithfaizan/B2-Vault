# Backup and restore runbook

What must be backed up:

| Data                                        | Where                                                      | Notes                                                                                              |
| ------------------------------------------- | ---------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Database (everything except uploaded files) | PostgreSQL (`DATABASE_URL`)                                | Single source of truth: exams, plans, notes + history, assessments, memory, chats, jobs, audit log |
| Uploaded files                              | `STORAGE_LOCAL_DIR` (local) or the Supabase Storage bucket | Search chunks are derived from these and are re-created by reprocessing                            |
| Configuration                               | `.env.local` / Vercel project env                          | Contains secrets — store in a password manager, never in the backup bucket                         |

Per-user backups are also available to every learner: **Settings → Your data → Download all my data** (JSON + original files + Markdown). That is portability, not a disaster-recovery substitute.

## Local install (embedded PostgreSQL, `npm run db:local`)

The embedded server ships `postgres`, `initdb` and `pg_ctl` but **not** `pg_dump`/`pg_restore`. Use either:

**A. Logical dump (preferred)** with any PostgreSQL 17 client (`winget install PostgreSQL.PostgreSQL.17`, `brew install libpq`, `apt install postgresql-client-17`):

```bash
# backup (app may keep running)
pg_dump "$DATABASE_URL" --format=custom --no-owner --file "backup-$(date +%F).dump"
# copy uploads
tar -czf "uploads-$(date +%F).tgz" .data/uploads
```

**B. Cold copy** — stop the app and `npm run db:local`, then copy the whole `.data/` folder (database + uploads). Restore by putting the folder back. Only valid for the same PostgreSQL major version.

### Restore (logical dump)

```bash
npm run db:local                       # empty or existing local server
createdb -h localhost -p 54329 -U postgres paw_restore   # or drop/recreate the target DB
pg_restore --no-owner --dbname "postgresql://postgres:postgres@localhost:54329/paw_restore" backup-YYYY-MM-DD.dump
tar -xzf uploads-YYYY-MM-DD.tgz        # restores .data/uploads
# point DATABASE_URL at paw_restore, then:
npm run db:migrate                     # applies migrations newer than the backup (no-op otherwise)
```

`db:reset` refuses to touch anything but `local`/`test` databases on loopback hosts, so a restore target cannot be wiped by mistake from a misconfigured shell.

## Docker Compose

```bash
docker compose exec postgres pg_dump -U paw --format=custom paw_local > backup.dump
docker compose cp web:/app/.data/uploads ./uploads-backup
```

Restore with `docker compose exec -T postgres pg_restore -U paw --clean --if-exists -d paw_local < backup.dump` and `docker compose cp ./uploads-backup/. web:/app/.data/uploads`.

## Vercel + Supabase (preview/production)

- **Database:** Supabase takes daily backups (retention depends on the plan; point-in-time recovery is a paid add-on). Additionally run a scheduled logical dump from a trusted machine or CI using `DIRECT_DATABASE_URL` (the non-pooled connection), and store it encrypted outside Supabase.
- **Files:** Supabase Storage is not included in database backups. Mirror the bucket periodically (e.g. `supabase storage cp -r ss:///documents ./bucket-backup` or any S3-compatible sync against the Storage S3 endpoint).
- Restore into a **new** project first, verify, then switch `DATABASE_URL`/`DIRECT_DATABASE_URL`/`SUPABASE_*` in the Vercel project and redeploy. Never point a local `.env.local` at production credentials (the env guard rejects remote databases locally unless `ALLOW_REMOTE_DATABASE=true`).

## Verifying a backup (do this monthly)

1. Restore into a scratch database (`paw_restore`) as above.
2. `DATABASE_URL=…/paw_restore npm run db:migrate` — must succeed.
3. Start the app against it and run `SMOKE_BASE_URL=http://localhost:3000 npm run test:smoke`.
4. Sign in as a known account, open a document (original file must download) and a note's history.
5. Drop the scratch database.

## After a restore

- Jobs that were `RUNNING` at backup time have expired leases and resume from their last checkpoint automatically.
- Documents whose files are missing show `FAILED` on reprocess; ask the user to re-upload or restore the file from the bucket mirror.
- If the restore went back in time, learners' Obsidian vaults may contain newer exports; the next vault sync reports those files as conflicts instead of overwriting them (ADR-0011).
