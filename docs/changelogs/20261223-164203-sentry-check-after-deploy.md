# Each release checks for new app problems

- After each release that Claude makes, it looks for problems people had in the app and fixes the real ones. This replaces the check every 4 hours.

Area: Docs
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1051

## Technical details

The rule is in `AGENTS.md`, "Shipping", and for the dispatcher in `docs/operations/dispatcher.md`. The skill marks an issue before it starts a fix, so two sessions do not take the same one.
