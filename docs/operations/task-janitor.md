# Task janitor (this repository)

The janitor is the `task-janitor` plugin of the shared stack (Shaked/ai), enabled in `.claude/settings.json` as `task-janitor@shaked-plugins`. This repository keeps no copy: the skill, the `/janitor` and `/status` commands and the scripts come from the plugin.

- Settings: `.claude/task-janitor.json`. Keys: `reportIssue` (the reports issue), `dispatcherIssue`, `boardIssue`, `manualTestsIssue`. Reply style: not checked (no `replyLint` key). Defaults: the plugin's README in Shaked/ai.
- Tests: `tests/unit/janitor-weekly-workflow.test.js` (the workflow) and `tests/unit/stack-host-config.test.js` (the settings file).

## Weekly run

`.github/workflows/janitor-weekly.yml` runs every Monday at 06:17 UTC and by hand. It checks out Shaked/ai at a pinned commit (only the janitor's skill folder, no credentials kept), runs pass 1 (`janitor.mjs fetch`, then `report`: GitHub search, no model), lints the text with the reply-style lint and posts it as one comment on the reports issue ([#497](https://github.com/Shaked/x-thread-draft-tool/issues/497), closed on purpose: a closed issue takes comments, and an open one is work for someone. Do not reopen it).

- It changes nothing else: no close, label, edit or delete. Permissions: `contents: read` and `issues: write`.
- Safe fixes and pass 2 (Claude sessions) need session tools, so they stay in `/janitor`. CI does not load comments; the report names the issues that need them read.
- Turn it off: set the repository variable `JANITOR_AUTO` to `off` (or `false`, any case), or disable the workflow in the Actions tab. `0` does not turn it off.
- The pinned commit is the `ref` of the checkout step. Change it on purpose, and run a dry run (`dry_run`) after the change.

## Requirements drift (weekly, #806)

The weekly workflow also runs `scripts/requirements-drift.mjs` after its report. It reads each standing requirement in [`requirements.md`](./requirements.md), measures the last 7 days on GitHub (GET calls only, no model), writes the report to the run's summary, and opens or comments on one open issue labelled `task` when a row fades. A row with no check is only in the summary. Close the drift issue when its rows are fixed. Floors and checks are written in that file; a session never lowers a floor. Tests: `tests/unit/requirements-drift.test.js`.
