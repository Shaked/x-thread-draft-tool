-- Server-key encryption, step 2 (E273 task H13b, #389; design note on #389, sections 3 and 5). SQL functions only.
-- A write sends its new text sealed, with a fresh nonce. The stored string is kept when the text did not change: a
-- sealed one when its MAC is the same (draft_keep_sealed, migration 017), an old plain one when the SHA-256 of its text
-- equals the hash the server sent next to the sealed value. So a replay writes nothing and the revision trigger sees no
-- change. The plain text itself is never sent to SQL for the comparison.
-- Additive and idempotent. Rollback: older code does not call these, so the migration can stay.
set local lock_timeout = '5s';

-- One value: `plain_hash` is the hex SHA-256 of the plain text that `new_value` seals, or null when nothing is sealed.
create or replace function draft_keep_value(old_value text, new_value text, plain_hash text) returns text
language sql immutable set search_path = pg_catalog, public as $$
  select case when old_value ~ '^xenc1:[1-9][0-9]{0,5}:[A-Za-z0-9_-]{22}:[A-Za-z0-9_-]{38,}$' then draft_keep_sealed(old_value, new_value)
              when plain_hash is not null and old_value is not null
               and encode(sha256(convert_to(old_value, 'UTF8')), 'hex') = plain_hash then old_value
              else new_value end
$$;

-- `patch` is { text?, embeddedTweet? } as the one-post route writes it; `hashes` is { text?, embeddedTweet? } or null.
-- Answers the patch with each field that did not change replaced by the stored string.
create or replace function draft_keep_patch(old_post jsonb, patch jsonb, hashes jsonb) returns jsonb
language sql immutable set search_path = pg_catalog, public as $$
  select patch
    || coalesce((select jsonb_object_agg(f.name, to_jsonb(draft_keep_value(old_post->>f.name, patch->>f.name, hashes->>f.name)))
                   from (values ('text'), ('embeddedTweet')) f(name)
                  where jsonb_typeof(patch->f.name) = 'string' and jsonb_typeof(old_post->f.name) = 'string'), '{}'::jsonb)
$$;

-- Every post of a full save: a new post takes the stored string of `text` and `embeddedTweet` from the old post with the
-- same id when the text is the same. `hashes` is an array in the order of `new_posts` (one { text?, embeddedTweet? } per
-- post, so two posts with the same id each keep their own hash), or null.
create or replace function draft_keep_posts(old_posts jsonb, new_posts jsonb, hashes jsonb) returns jsonb
language sql stable set search_path = pg_catalog, public as $$
  select case when jsonb_typeof(new_posts) is distinct from 'array' then new_posts else coalesce((
    select jsonb_agg(
             case when jsonb_typeof(n.value) <> 'object' then n.value
                  else n.value || draft_keep_patch(o.value, n.value - 'id' - 'images', hashes->((n.ord - 1)::int)) end
             order by n.ord)
      from jsonb_array_elements(new_posts) with ordinality n(value, ord)
      left join lateral (
        select e.value from jsonb_array_elements(case when jsonb_typeof(old_posts) = 'array' then old_posts else '[]'::jsonb end) e(value)
         where jsonb_typeof(e.value) = 'object' and e.value->>'id' = n.value->>'id' limit 1
      ) o on true
  ), '[]'::jsonb) end
$$;
