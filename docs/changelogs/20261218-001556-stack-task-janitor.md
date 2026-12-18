# The weekly task janitor now comes from the shared stack

- The weekly janitor report and its commands now run the task janitor from the shared stack, so every project follows the same rules.
- The app itself does not change.

Area: Docs
Link: https://github.com/Shaked/x-thread-draft-tool/issues/972

## Technical details
- Removed the task-janitor plugin folder, its links and its wrapper scripts. The weekly workflow checks out Shaked/ai at a pinned commit (sparse, no credentials kept) and reads the settings from .claude/task-janitor.json.
