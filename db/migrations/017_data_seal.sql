-- Server-key encryption, step 1 (E273 task H13a1, #677; design note on #389). Tables and two SQL functions only.
-- No code writes a row yet, and nothing here changes an existing table or row. Tables hold no draft text and no key
-- in the clear: `fingerprint` is the first 16 hex characters of a SHA-256 over a check string and the master key,
-- `wrapped` is a user key locked under a master key that never enters the database.
-- Additive and idempotent. Rollback: older code ignores these objects, so the migration can stay.
-- A migration waits at most 5 s for a lock, so a deploy fails fast instead of hanging.
set local lock_timeout = '5s';

create table if not exists data_key_masters (
  master_no integer primary key check (master_no >= 1),
  fingerprint text not null check (fingerprint ~ '^[0-9a-f]{16}$'),
  created_at timestamptz not null default now(),
  -- Written once, the first time sealing turns on in this environment; never cleared (design note 2.3).
  sealing_on_since timestamptz
);

create table if not exists user_data_keys (
  user_id uuid not null references users(id) on delete cascade,
  key_no integer not null check (key_no >= 1),
  master_no integer not null check (master_no >= 1),
  wrapped text not null check (wrapped ~ '^[A-Za-z0-9_-]{60,}$'),
  created_at timestamptz not null default now(),
  primary key (user_id, key_no)
);
create index if not exists user_data_keys_master_idx on user_data_keys (master_no);

-- A sealed value keeps its stored string when its MAC (the third part) is unchanged, so an unchanged field is not a new
-- random string and the revision trigger (`is distinct from`) sees no change. Both values must look sealed.
create or replace function draft_keep_sealed(old_value text, new_value text) returns text
language sql immutable set search_path = pg_catalog, public as $$
  select case when old_value ~ '^xenc1:[1-9][0-9]{0,5}:[A-Za-z0-9_-]{22}:[A-Za-z0-9_-]{38,}$'
               and new_value ~ '^xenc1:[1-9][0-9]{0,5}:[A-Za-z0-9_-]{22}:[A-Za-z0-9_-]{38,}$'
               and split_part(old_value, ':', 2) = split_part(new_value, ':', 2)
               and split_part(old_value, ':', 3) = split_part(new_value, ':', 3)
              then old_value else new_value end
$$;

-- The same for every post: a new post takes the old string of `text` and `embeddedTweet` from the old post with the same id.
create or replace function draft_keep_sealed_posts(old_posts jsonb, new_posts jsonb) returns jsonb
language sql stable set search_path = pg_catalog, public as $$
  select case when jsonb_typeof(new_posts) is distinct from 'array' then new_posts else coalesce((
    select jsonb_agg(
             case when jsonb_typeof(n.value) <> 'object' then n.value
                  else n.value
                    || case when jsonb_typeof(n.value->'text') = 'string' and jsonb_typeof(o.value->'text') = 'string'
                            then jsonb_build_object('text', draft_keep_sealed(o.value->>'text', n.value->>'text')) else '{}'::jsonb end
                    || case when jsonb_typeof(n.value->'embeddedTweet') = 'string' and jsonb_typeof(o.value->'embeddedTweet') = 'string'
                            then jsonb_build_object('embeddedTweet', draft_keep_sealed(o.value->>'embeddedTweet', n.value->>'embeddedTweet')) else '{}'::jsonb end
             end order by n.ord)
      from jsonb_array_elements(new_posts) with ordinality n(value, ord)
      left join lateral (
        select e.value from jsonb_array_elements(case when jsonb_typeof(old_posts) = 'array' then old_posts else '[]'::jsonb end) e(value)
         where jsonb_typeof(e.value) = 'object' and e.value->>'id' = n.value->>'id' limit 1
      ) o on true
  ), '[]'::jsonb) end
$$;
