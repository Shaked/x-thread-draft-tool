# Library updates go live by themselves

- When every check of a library update passes, it goes live without waiting for a person.

Use: Nothing to do.
Area: Security
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1187

## Technical details

`.github/workflows/merge-dependabot.yml` runs every two hours with the action `dependabot-merge` of Shaked/ai. The daily check no longer reviews these updates.

Screenshot: not needed, only a workflow change
