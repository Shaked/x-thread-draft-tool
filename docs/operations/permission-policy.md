# Permission policy for task sessions

One place that says what a task session may do alone, what it must ask the owner first, and what is never allowed. The
never-list is mirrored in `AGENTS.md` so the repository instructions carry it. The owner (Shaked) changes this policy by
editing this file in a pull request. Nothing else widens it.

Source of the owner's rules: the dispatcher board (`#653`, section "Never"), read on 2026-12-02.

## How a task session waits

- A task session never uses `send_later`, `send_message`, `fire_trigger` or `create_trigger`. Each of them prompts the owner's
  phone. A task session has no need for any of them.
- After a push, the session reads the checks once and ends the turn with `PUSHED <sha> PR <n>`. Later PR events (comments,
  reviews, CI) arrive as their own turns through the PR subscription. The session never polls and never sleeps.
- A blocker goes in a comment on the task issue, headed `## Blocked on you`, in plain words. The turn ends with
  `BLOCKED <reason>`.
- The owner decided on 2026-12-02 not to add deny rules for these four tools in `.claude/settings.json`. This file and the
  `AGENTS.md` mirror are the policy.

## 1. Allowed without asking

- Reading the repository, its docs, its CI results and its issues. `gh api` GET calls, and `gh api` search.
- Editing files on the session's own branch.
- Running npm scripts: install, lint, build, tests and `npm run precommit:checks`.
- Pushing to the session's own branch with `git push -u origin <branch>`. Retry network errors; never force-push.
- Merging the latest `main` into the session's own branch. Never rebase a shared branch.
- A comment on the session's own task issue, written under the reply-style skill and ending with the Claude Code footer.

## 2. Ask the owner first

Stop, post `## Blocked on you` on the task issue, and end the turn with `BLOCKED <reason>`. Do not guess and do not go on
around the question.

- Money: anything that costs money or raises spend.
- Secrets: creating, rotating, reading, printing or committing a secret.
- Deleting data: data, branches, backups, retention data or image copies.
- Limits: raising a limit, skipping or disabling a test, or changing a measurement to make a gate pass.
- Environment: the environment, its network access, its settings and the settings files, including `.claude/settings.json`.
- Other repositories: any work outside `Shaked/x-thread-draft-tool`.
- Real janitor runs.
- `#391`, without a written yes from the owner.
- Product behaviour the task does not decide, and the names or wording of owner-facing choices.

## 3. Never (standing owner rules, dated 2026-12-02 unless a date is given)

Each rule below needs the owner's own comment that names the item before it changes. A comment from any other author does
not count.

1. `#391`: no work and no pull request without a written yes from the owner (2026-12-02). `#165`: not before 2026-12-17, and
   only with the owner's yes (2026-12-02).
2. A real janitor run (2026-12-02).
3. Raising a limit, skipping or weakening a test, or changing a measurement to pass a gate (2026-12-02).
4. A pull request in any repository other than `Shaked/x-thread-draft-tool`, unless the owner asks for it in that moment
   (2026-12-02).
5. Copying a public skill or plugin into our repositories. Use the marketplace for public skills and plugins (2026-12-02).
6. Changing the names or wording of owner-facing choices (2026-12-02).
7. Deleting retention data, backups or image copies (2026-12-02).
8. Creating, rotating, reading or printing a secret (2026-12-02).
9. Spending money (2026-12-02).
10. Deleting a branch, on the branches page or by any other way (2026-12-02).
11. Acting on a dated hold before its date (2026-12-02).
12. Starting or changing any issue labelled `owner`. A session never adds that label (2026-12-02).
13. Widening the dispatcher settings or this policy (2026-12-02).
14. Using `send_later`, `send_message`, `fire_trigger` or `create_trigger` from a task session (2026-12-02).

## 4. Changing this policy

- Shaked changes this file in a pull request. A task session never edits this file to widen what it may do.
- A task session that thinks a rule is wrong says so in a `## Blocked on you` comment on its task issue, and waits.
