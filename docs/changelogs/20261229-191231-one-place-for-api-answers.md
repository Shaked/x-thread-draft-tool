# One reader for every server answer

- Drafts and marks load as before, with less code behind them.

Area: Editor
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1180

## Technical details

`request`, `draftsApi.check` and `marksApi.list` in `src/utils/api.js` each read the answer and built the error. One function does it now.

Screenshot: not needed, no text, control or look changes.
