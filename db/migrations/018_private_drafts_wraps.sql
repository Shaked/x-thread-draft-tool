-- Private drafts, step 1 (E273 task H15, #393). One row per user: the browser's public key and two wraps of the
-- private key (under a passphrase, under a recovery code). The server cannot open either wrap: it holds no secret
-- for them and never sees the passphrase, the code or the plain private key. No draft is locked by this table.
-- Additive and idempotent. Rollback: older code ignores the table, so the migration can stay.
-- A migration waits at most 5 s for a lock, so a deploy fails fast instead of hanging.
set local lock_timeout = '5s';

create table if not exists user_keys (
  user_id uuid primary key references users(id) on delete cascade,
  public_key jsonb not null,
  wrapped_private text not null,
  wrapped_private_recovery text not null,
  salt text not null,
  iterations integer not null check (iterations between 600000 and 10000000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
