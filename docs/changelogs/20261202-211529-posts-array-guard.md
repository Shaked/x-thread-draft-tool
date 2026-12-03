# Saving a damaged draft no longer fails

- A draft whose saved post list is damaged now saves the posts you send, instead of an error.

Area: Drafts
Link: https://github.com/Shaked/x-thread-draft-tool/pull/709

## Technical details

`server/routes/drafts.js` (`READABLE_POSTS`, `MERGED_POSTS`) reads a non-array `posts` as empty, as migration 015 does. Test: `tests/api/drafts-read-embeds.test.js` (#688).
