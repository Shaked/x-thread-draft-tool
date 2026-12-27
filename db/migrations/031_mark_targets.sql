-- Marks on images, embedded posts and whole posts (docs/plans/mark-media.md section 4.1, #1147).
-- target: what the mark is on. A mark on words keeps its range. Any other mark stores the range 0..1, which the routes never show
-- (start_at and end_at stay required, so this migration only adds), and its quote holds the image's or the embedded post's address
-- (sealed like any quote), or '' for a whole post. options: the choices of a diagram mark (no user text).
-- Additive and idempotent. Rollback: older code would read the rows of other targets as marks on the first character; clear them
-- with the resolve route first.
set local lock_timeout = '5s';

alter table draft_marks add column if not exists target text not null default 'text';  -- text, image, embed or post; checked in the route
alter table draft_marks add column if not exists options jsonb;                         -- { language, direction } of a diagram mark, else null
