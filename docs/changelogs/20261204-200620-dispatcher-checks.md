# Owner question checks switch on by themselves

- The dispatcher's regular check now turns on the owner question checks by itself, so no hand step is needed.
- A malformed question entry is let through instead of stopping the question. Well-formed questions are still checked.
- Bot comments keep their limits behind more invisible or formatting marks, such as a bullet or a short HTML tag.

Area: Security
Link: https://github.com/Shaked/x-thread-draft-tool/pull/809

## Technical details

- `scripts/dispatcher-tick.mjs`: `ensureOwnerMarker` creates the marker file when it is missing (one warning line on failure, the tick goes on); `GROKBOT_PREFIX` also skips U+FFA0, U+2800, `~`, `#`, `- `, and an HTML tag, and ignores invisible characters inside the brackets.
- `plugins/reply-style/scripts/question-hook.mjs`: `null` or non-object question and option entries exit 0. Plugin reply-style 0.3.6.
- Tests: `tests/unit/dispatcher-tick.test.js` and `tests/unit/question-hooks.test.js`; every marker test uses a temp `REPLY_STYLE_OWNER_MARKER`.
- Docs: `docs/operations/dispatcher.md`, `docs/operations/reply-style.md`.
- Part of the dispatcher checks task.
