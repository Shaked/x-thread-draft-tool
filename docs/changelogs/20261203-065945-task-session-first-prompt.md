# Task sessions get one written first prompt

- Every task session now starts from a written first prompt that never asks the owner to schedule or message.
- A task session ends after its push, and pull request events wake it again.

Area: Docs
Link: https://github.com/Shaked/x-thread-draft-tool/pull/PENDING

## Technical details

- New docs/operations/dispatcher-child-prompt.md: the first prompt template, the stop rule and the last-line formats.
- AGENTS.md: the wait rule now says task sessions do not schedule wake-ups.
- tests/unit/permission-docs.test.js: fails when a task-facing doc tells a session to use send_later, send_message, fire_trigger or create_trigger.
