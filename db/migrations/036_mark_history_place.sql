-- Whether a cleared mark still fits the place it was on (#1170 Task 1). quote_check is a sealed SHA-256 of what the mark was on: the marked
-- words, the address of a marked image or the link of an embedded post. The server compares it with the draft as it is now, so the history
-- can say that the words changed without keeping them. null is unknown: rows from before this migration, a mark on a whole post, and a mark
-- the editor removed itself. It goes with the user, the draft or the lock of the draft, like the row.
-- Additive and idempotent. Rollback: older code never reads or writes this column.
set local lock_timeout = '5s';

alter table mark_history add column if not exists quote_check text;
