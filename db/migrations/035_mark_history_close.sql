-- How a mark was closed, and the place it was on (#1170 Task 1). mark_history keeps these for marks cleared from now on.
-- closed_as: resolved (cleared with an edit that was saved), dismissed (the owner removed the mark), cleanup (the editor removed it: a mark
-- joined into another one, an undone or a cancelled mark). null means unknown: every row from before this migration, and a clear that does
-- not say why. post_id, start_at, end_at (null for a mark that is not on words) and options are the mark's own values.
-- draft_marks.quote is not kept: the marked words, the address of a marked image or the link of a marked embedded post.
-- Additive and idempotent. Rollback: older code never reads or writes these columns.
set local lock_timeout = '5s';

alter table mark_history
  add column if not exists closed_as text check (closed_as in ('resolved', 'dismissed', 'cleanup')),
  add column if not exists post_id text,
  add column if not exists start_at integer,
  add column if not exists end_at integer,
  add column if not exists options jsonb;
