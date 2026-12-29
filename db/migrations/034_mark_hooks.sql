set local lock_timeout = '5s';

create table if not exists bot_hooks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  label text not null,
  url text not null,
  sender_key text not null check (sender_key like 'xenc1:%'),
  is_default boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists bot_hooks_owner on bot_hooks(user_id);
create unique index if not exists bot_hooks_default on bot_hooks(user_id) where is_default;

create table if not exists mark_hook_deliveries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  draft_id uuid not null references drafts(id) on delete cascade,
  bot_hook_id uuid references bot_hooks(id) on delete set null,
  bot_label text not null,
  request_id uuid not null,
  version integer not null,
  marks_etag text not null,
  hook_updated_at timestamptz not null,
  mark_ids uuid[] not null,
  resend_of uuid,
  status text not null check (status in ('pending','sent','failed','unknown')),
  http_status integer,
  error_code text,
  created_at timestamptz not null default clock_timestamp(),
  finished_at timestamptz,
  unique(user_id, request_id)
);
create index if not exists mark_hook_deliveries_owner on mark_hook_deliveries(user_id, created_at desc);
create index if not exists mark_hook_deliveries_draft on mark_hook_deliveries(draft_id, bot_hook_id, created_at desc);

create table if not exists mark_hook_requests (
  user_id uuid not null references users(id) on delete cascade,
  request_id uuid not null,
  delivery_id uuid not null references mark_hook_deliveries(id) on delete cascade,
  input jsonb not null,
  primary key(user_id, request_id)
);
create index if not exists mark_hook_requests_delivery on mark_hook_requests(delivery_id);

create table if not exists mark_hook_limits (
  user_id uuid primary key references users(id) on delete cascade,
  recent timestamptz[] not null check (cardinality(recent) <= 10)
);
