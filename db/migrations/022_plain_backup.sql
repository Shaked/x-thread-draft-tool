-- Encrypting existing drafts (E273 task H14, #391). One backup column on each table that holds draft text. The job
-- `scripts/encrypt-drafts.mjs` copies the plain value here before it writes the sealed one, so a batch can be undone
-- until the owner approves clearing the backup. The column holds draft text: it is a draft column for the leak scan and goes with the row.
-- Additive and idempotent: three nullable columns, no row is changed. Nothing in the app reads them.
-- Rollback: older code ignores the columns, so the migration can stay.
-- A migration waits at most 5 s for a lock, so a deploy fails fast instead of hanging.
set local lock_timeout = '5s';

alter table drafts add column if not exists plain_backup jsonb;
alter table draft_revisions add column if not exists plain_backup jsonb;
alter table draft_post_versions add column if not exists plain_backup jsonb;
