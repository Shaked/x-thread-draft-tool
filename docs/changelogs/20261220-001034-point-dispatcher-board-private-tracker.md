# Point the dispatcher board at its private tracker

- The dispatcher board now reads its tasks from a private tracker, so the public issue list no longer drives it.

Area: Admin
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1015

## Technical details

Config only: `.claude/dispatcher-board.json` names the private tracker in `tracker`, adds the `labels` map, sets the board and the `neverPick` and `trackers` lists, drops the `notBefore` key, and adds the `tracker_ref`, `issue_ref` and `tracker` placeholders to `childPrompt`. No app code changes.
