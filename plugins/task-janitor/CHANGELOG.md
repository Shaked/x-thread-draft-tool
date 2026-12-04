# Changelog

## 0.1.6

- The janitor never calls an issue "untouched" while the dispatcher board lists it as running. The running list comes from the board's `board-state` line and its "Running now" rows (one read of the board, never an edit). A same-title close stays `dispatcher` for a running issue, and when the board cannot be read.
- New config key `task-janitor.boardIssue` (the board's issue number). Not set: the janitor reads no board and no same-title close is `allowed`.

## 0.1.5

- The status board no longer flags a working session for having no `CLAIM` on its issue: no session posts one any more (the dispatcher's "Running now" table records who works on what, the owner, 2026-12-04: "Drop it"). The model and two-issues flags are unchanged.
- The `CLAIM` checks (the heartbeat, the orphan claim, the matcher) still read `CLAIM` comments written before that date, and their messages no longer ask for a new one. An orphan session says to link it by the `#NNN` in its title.

## 0.1.4

- The status board flags a working session that runs on a model the rule does not give its issue, has no live claim of its own on the issue, or works on two open issues. A model other than the default needs an Executor line and an owner decision line from a trusted commenter. A validator session is not flagged.
- The dump step reads the model of every working session in scope, not only failed ones, so the status board can check the model. An owner decision counts only with the repository owner's name in its first line.

## 0.1.3

- The skill reads comments and PR review threads with `gh api` REST (no retired GitHub MCP tool), and a session never adds the label `owner`: it posts `## Blocked on you`.

## 0.1.2

- A title word is cut at 24 code points, not 24 UTF-16 units, so an astral letter is never split.

## 0.1.1

- The words of an issue title in a report go through an allowlist (NFKC, then letters, digits, spaces and hyphens only),
  so a title written by an outsider cannot ping a user, link, or inject markup when the report is posted. Punctuation in
  a description is gone (a comma or colon).
- When the reply-style lint is set, a title description it rejects (Hebrew, an emoji, a filler word) becomes "title held back by lint", so one title cannot stop a posted report.
- `fetch` leaves the report issue out of the `RELEASE` and `CLAIM` marker lists.

## 0.1.0

- First release as a plugin. The janitor, the session matcher, the status board, their skill, the `janitor-summary` and
  `status-board` templates and the `/janitor` and `/status` commands moved here from the repository's own folders.
- Settings come from `.claude/agent-kit.json` (`repo`, `owner`, and the `task-janitor` section: `replyLint`,
  `manualTestsIssue`, `reportIssue`, `dispatcherIssue`). Without them the report says "Reply style: not checked" and
  the optional issues are left out.
- The scripts run from the plugin folder; the repository keeps thin wrappers in `scripts/` that call the same `main()`.
