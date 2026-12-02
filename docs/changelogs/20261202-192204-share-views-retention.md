# Old share-link views are deleted after 30 days

- Records of who opened a shared link are kept for 30 days after the last visit, then deleted.
- Deletion runs quietly in small batches after a share link is opened, at most once an hour. It never slows down or breaks the share page.

Area: Security
Link: https://github.com/Shaked/x-thread-draft-tool/pull/702

## Technical details

`server/share/retention.js`, called from `server/routes/share.js`. Test in `tests/api/share-views-retention.test.js`.
Screenshot: not needed, no UI change.
