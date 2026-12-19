# Merges after review run without a prompt

- `.claude/settings.json` allows two commands: the REST merge call pinned to the reviewed sha by merge commit, and the board's `merge-at-sha.sh`.
- Written by the stack's `setup session` (shaked-stack 0.10.0). Auto mode no longer asks before these merges.
