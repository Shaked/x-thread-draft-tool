# Old Supabase move tools removed

- The two hand-started jobs of the old Supabase move are gone. They could no longer run.

Area: Security
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1103

## Technical details

- Removed `.github/workflows/supabase-backup.yml` and `.github/workflows/data-migrate.yml`. Both last ran on 2026-11-07.
- The five Supabase secrets they name are no longer stored. No secret is deleted by this change.
- `scripts/migrate-from-supabase.mjs` stays, because two API tests import it. `scripts/supabase-db-url.sh` is removed: only the two workflows called it.
- No workflow reads `BACKUP_PASSPHRASE`, `BLOB_READ_WRITE_TOKEN` or `DATABASE_URL_UNPOOLED` from GitHub secrets any more.
