-- Feature flag audience (#956): each flag has one audience (none, admin or all) and one on-value, stored once here.
-- Before, each flag lived in the admin's own users.ui_flags. The rows below start at audience admin with the admin's
-- current value (GitHub id 960015, server/admin/identity.js; a missing or unknown value becomes the flag's default), so
-- nothing changes for anyone on deploy. Additive and idempotent. users.ui_flags is not touched: an account's own
-- `encryption` value (set by the admin for that account) stays, and older code still reads the old copies.
-- Rollback: older code never reads this table; the admin's old values are still in users.ui_flags.
set local lock_timeout = '5s';

create table if not exists feature_flags (
  name text primary key,
  audience text not null default 'admin' check (audience in ('none', 'admin', 'all')),
  value text not null,
  updated_at timestamptz not null default now()
);

insert into feature_flags (name, audience, value)
select f.name, 'admin', case when a.v = any (f.allowed) then a.v else f.def end
  from (values
    ('look', 'default', array['default', 'rare']),
    ('components', 'default', array['default', 'rare']),
    ('share_views', 'off', array['off', 'on']),
    ('encryption', 'shadow', array['shadow', 'no', 'yes'])
  ) as f(name, def, allowed)
  left join lateral (select u.ui_flags ->> f.name as v from users u where u.github_id = 960015 limit 1) a on true
on conflict (name) do nothing;
