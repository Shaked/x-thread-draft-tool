# Share link test proves one use, even under two fetches

- The one-time share link test now checks that a second fetch is refused as already used, with no thread text.
- The concurrent-fetch test now checks that exactly one of two fetches gets the thread.

Area: Security
Link: https://github.com/Shaked/x-thread-draft-tool/pull/PENDING

## Technical details

Tests only: `tests/api/share.test.js`. The share route is unchanged.
