# A share page that stays open keeps its pictures

- A share page you left in another tab, or come back to after a while, shows its pictures again instead of blank boxes.
- A page you are looking at is never reloaded under you, so you keep your place.

Area: Drafts
Link: https://github.com/Shaked/x-thread-draft-tool/pull/933

## Technical details

Screenshot: img/20261208-225027-share-image-refresh.png

- `src/pages/XThreadPreviewPage.jsx`: the plain share page refetches `/api/share/<token>?format=html&refresh=1` only while the tab is hidden (checked every 8 minutes), and once when the tab is shown again after more than 8 minutes. Only a page with signed links (`&sig=`) does it. A failed refresh keeps the shown page; a 410 stops the refreshing.
- `tests/e2e/x-thread-page.spec.ts`: a fake clock; no request while the tab is visible, one on return after 11 minutes, one in the background while hidden, none after a 410.
- `server/routes/share.js`, `server/share/views.js`: the refresh asks with `&refresh=1`; the view record then moves `last_seen_at` but adds no view, so an open tab does not inflate the viewer count.
- `tests/api/share-views-record.test.js`: a refresh adds no view; a first open with it is still recorded.
