# Dispatcher child prompt (task session)

The stack builds each task session's first prompt from `childPrompt` in `.claude/dispatcher-board.json`, which names this repository's checks and changelog rule. The rules a task session follows are in [`permission-policy.md`](./permission-policy.md).

- Items that wait for Shaked use `AskUserQuestion`; the rule and its owner note are in [`dispatcher-host-rules.md`](./dispatcher-host-rules.md).
- Never merge a pull request.
- Task sessions never use `send_later`, `send_message`, `fire_trigger` or `create_trigger`. Task sessions do not schedule wake-ups.
- The last-line formats and the stop rule are in `dispatcher-host-rules.md`.
