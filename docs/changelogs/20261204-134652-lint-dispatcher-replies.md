# Dispatcher messages are checked for plain words

- Comments that start with `[dispatcher]` are now checked by the same reply rules as the other agent comments.
- Process words such as `sha` and `PASS` are flagged, with the plain words to write instead.
- A question under "Blocked on you" must say what happens if nobody answers.

Area: Docs
Link: https://github.com/Shaked/x-thread-draft-tool/issues/777

## Technical details
- Plugin reply-style 0.3.3: rules `jargon` and `no-default`; comment lint kind for `[dispatcher]`; `reply-style.jargon` in `.claude/agent-kit.json`.
- Not wired (owner decision, `.claude/settings.json` and the environment): `REPLY_STYLE=owner` for the dispatcher, the Stop hook's no-repeat check, the `AskUserQuestion` hook.
