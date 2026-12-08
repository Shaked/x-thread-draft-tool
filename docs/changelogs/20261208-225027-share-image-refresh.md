# A share page that stays open keeps its pictures

- A share page asks for fresh picture links every 8 minutes, so the pictures still show after the page has been open for an hour.
- Before, the picture links stopped working after 10 minutes and the pictures went blank.

Area: Drafts
Link: https://github.com/Shaked/x-thread-draft-tool/pull/933

## Technical details

Screenshot: img/20261208-225027-share-image-refresh.png

- `src/pages/XThreadPreviewPage.jsx`: the plain share page refetches `/api/share/<token>?format=html` every 8 minutes, only when the page holds signed links (`&sig=`); a failed refresh keeps the shown page.
- `tests/e2e/x-thread-page.spec.ts`: a fake clock moves 11 minutes; the picture link in the frame is the fresh one.
- `server/routes/share.js`, `server/share/views.js`: the refresh asks with `&refresh=1`; the view record then moves `last_seen_at` but adds no view, so an open tab does not inflate the viewer count.
- `tests/api/share-views-record.test.js`: a refresh adds no view; a first open with it is still recorded.
