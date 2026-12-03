-- Server-key encryption, step 2 (E273 task H13b, #389; design note on #389, sections 3 and 5). One SQL function only.
-- A one-post edit (PATCH /drafts/:id/posts/:postId) sends its new text sealed, with a fresh nonce. The stored string is
-- kept when the text did not change: a sealed one when its MAC is the same (draft_keep_sealed, migration 017), an old
-- plain one when the SHA-256 of its text equals the hash the server sent next to the sealed value. So a replay writes
-- nothing and the revision trigger sees no change. The plain text itself is never sent to SQL for the comparison.
-- Additive and idempotent. Rollback: older code does not call it, so the migration can stay.
set local lock_timeout = '5s';

-- `patch` is { text?, embeddedTweet? } as the route writes it; `hashes` is { text?, embeddedTweet? } of hex SHA-256 of the
-- plain values, or null when nothing is sealed. Answers the patch with each field that did not change replaced by the stored string.
create or replace function draft_keep_patch(old_post jsonb, patch jsonb, hashes jsonb) returns jsonb
language sql immutable set search_path = pg_catalog, public as $$
  select patch
    || coalesce((select jsonb_object_agg(f.name,
                   case when old_post->>f.name ~ '^xenc1:[1-9][0-9]{0,5}:[A-Za-z0-9_-]{22}:[A-Za-z0-9_-]{38,}$'
                        then to_jsonb(draft_keep_sealed(old_post->>f.name, patch->>f.name))
                        when hashes->>f.name is not null
                         and encode(sha256(convert_to(old_post->>f.name, 'UTF8')), 'hex') = hashes->>f.name
                        then old_post->f.name
                        else patch->f.name end)
                   from (values ('text'), ('embeddedTweet')) f(name)
                  where jsonb_typeof(patch->f.name) = 'string' and jsonb_typeof(old_post->f.name) = 'string'), '{}'::jsonb)
$$;
