-- Private drafts, step 2 (E273 task H16, #394). A locked draft keeps its title and the text of each post only as
-- ciphertext sealed to the user's public key (server/locked-drafts.js); the server never holds the key to open it.
-- `locked` says which format the row holds. The two columns on user_keys hold the one-time proof that a browser can open
-- the key before it may replace the wraps: a SHA-256 of a random value, never the value. Additive and idempotent.
-- Rollback: older code ignores the columns, so the migration can stay. No row is locked by this migration.
-- A migration waits at most 5 s for a lock, so a deploy fails fast instead of hanging.
set local lock_timeout = '5s';

alter table drafts add column if not exists locked boolean not null default false;
alter table user_keys add column if not exists proof_hash text check (proof_hash ~ '^[0-9a-f]{64}$');
alter table user_keys add column if not exists proof_expires_at timestamptz;
