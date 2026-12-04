# The janitor no longer calls a running task untouched

- The janitor reads the dispatcher board's running list (one read, never an edit). A same-title issue that a session is working on is never closed by an agent alone, even with no CLAIM and no pull request.
- If the board cannot be read, the janitor leaves the close to the dispatcher.

Area: Docs
Link: https://github.com/Shaked/x-thread-draft-tool/issues/821
