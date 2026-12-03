-- Private drafts, step 3 (E273 task H17, #397). A share link of a locked draft holds a snapshot of the draft that the browser
-- encrypted with a random share key. The key travels only in the part of the link after #, which a browser never sends, so
-- the server keeps ciphertext it cannot open. Null for every link of a normal draft. Additive and idempotent.
-- Rollback: older code ignores the column, so the migration can stay.
-- A migration waits at most 5 s for a lock, so a deploy fails fast instead of hanging.
set local lock_timeout = '5s';

alter table share_tokens add column if not exists snapshot jsonb;
