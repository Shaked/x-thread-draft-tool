# Upload links explain how to repair a draft

- When a draft's post list is damaged, creating or opening an image upload link now gives a clear message to save an empty post list first, instead of a server error.

Area: Drafts
Link: https://github.com/Shaked/x-thread-draft-tool/pull/PR_NUM
Screenshot: not needed, an API error answer

## Technical details

- `server/routes/upload-links.js`: create and open answer 400 when the stored `posts` is not an array.
- `tests/api/upload-links.test.js`: a non-array `posts` gives that 400 for create (no link stored) and for open.
