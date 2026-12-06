-- Sign in with X (#830). An account is a GitHub account, an X account, or both.
-- `github_id` becomes nullable: an account made by an X sign-in has only `x_id`. Every account keeps at least one of the two.
-- The two email columns hold a SHA-256 (hex) of the trimmed, lowercased address, only when the provider marks it verified.
-- No plain email is stored. The hashes are only compared at sign-in; no route returns them and no log or audit row holds them.
-- Additive and idempotent: no row is changed. Rollback: older code never reads the new columns; it still needs a github_id
-- on every row it signs in, which X-only rows lack, so roll back only before any X-only account exists, or leave this migration.
set local lock_timeout = '5s';

alter table users alter column github_id drop not null;
alter table users add column if not exists x_id text;
alter table users add column if not exists github_email_hash text;
alter table users add column if not exists x_email_hash text;

create unique index if not exists users_x_id_key on users (x_id);
create index if not exists users_github_email_hash_idx on users (github_email_hash) where github_email_hash is not null;
create index if not exists users_x_email_hash_idx on users (x_email_hash) where x_email_hash is not null;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'users_has_identity') then
    alter table users add constraint users_has_identity check (github_id is not null or x_id is not null);
  end if;
end $$;
