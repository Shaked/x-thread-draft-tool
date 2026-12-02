-- Share-link views, table only (E636 task S1, #669). No code writes a row yet: the recording task does.
-- The table holds no token (link_ref is the first 16 hex characters of the SHA-256 of the token), no draft text,
-- no raw IP address (ip_prefix is a /24 or a /48) and no raw user agent (ua_summary is a parsed summary of at most 80 characters).
-- Additive and idempotent. Rows go with the draft, with the owner and with the viewer's account, so deleting a viewer
-- deletes their views (plan D9).
-- A migration waits at most 5 s for a lock, so a deploy fails fast instead of hanging.
set local lock_timeout = '5s';

create table if not exists share_link_views (
  id uuid primary key default gen_random_uuid(),
  draft_id uuid not null references drafts(id) on delete cascade,
  owner_id uuid not null references users(id) on delete cascade,
  link_ref text not null check (link_ref ~ '^[0-9a-f]{16}$'),
  viewer_user_id uuid references users(id) on delete cascade,
  format text not null check (format in ('html', 'md')),
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  views integer not null default 1 check (views >= 1),
  ip_prefix text check (ip_prefix is null or ip_prefix ~ '^(\d{1,3}\.){3}0/24$' or ip_prefix ~ '^[0-9a-f]{1,4}(:[0-9a-f]{1,4}){2}::/48$'),
  country text check (country is null or country ~ '^[A-Z]{2}$'),
  ua_summary text check (ua_summary is null or char_length(ua_summary) <= 80),
  is_bot boolean not null default false,
  dedupe_key text not null
);
create index if not exists share_link_views_owner_idx on share_link_views (owner_id, draft_id, last_seen_at desc);
