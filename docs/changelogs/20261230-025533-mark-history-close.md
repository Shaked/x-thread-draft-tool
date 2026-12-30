# The app remembers how each mark was closed

- From now on the app keeps whether an edit handled a mark, you removed it, or you undid it.
- A later update will show this history in Mark mode.

Use: Nothing to do. It works for accounts with Markers on.
Area: Editor
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1186

## Technical details

Implements #1170 Task 1, first part. Migration `035_mark_history_close.sql` adds `closed_as`, `post_id`, `start_at`, `end_at` and `options` to `mark_history`. `POST /drafts/:id/marks/resolve` takes an optional `as`: `resolved`, `dismissed` or `cleanup`. Older rows and a clear without a reason read as unknown. The marked words and the address of a marked image or post are not kept.

Screenshot: not needed, nothing on the screen changes
