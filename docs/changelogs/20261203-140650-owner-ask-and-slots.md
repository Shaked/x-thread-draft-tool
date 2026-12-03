# Questions reach the owner, no idle work slots

- When work waits for the owner, the agent now asks him a direct question in chat instead of leaving a note he has to find.
- The work queue stays full: a free place gets the next task right away, and stays empty only when no work is left.

Area: Docs
Link: https://github.com/Shaked/x-thread-draft-tool/issues/731

## Technical details

Two owner rules of 2026-12-03 in `AGENTS.md` ("Talking to Shaked" and "Where the work is"), one line each in
`docs/operations/permission-policy.md` and `docs/operations/dispatcher-child-prompt.md`, pinned by
`tests/unit/permission-docs.test.js`.
