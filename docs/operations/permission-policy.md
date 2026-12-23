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
- That comment alone does not reach the owner. The dispatcher asks him with the question tool (`AskUserQuestion`) in its next
  turn, not on its next poll; a session the owner talks to asks him the same way itself (`AGENTS.md`, "Talking to Shaked").
- The dispatcher keeps `MAX_SESSIONS` sessions busy: a free slot stays empty only when no work on the list in [`dispatcher.md`](./dispatcher.md)
  ("Start and slots") exists. It never fills a slot with `#391`, with `#165` before 2026-12-17, with an issue labelled
  `owner`, `held` or `parked`, or with anything in section 3, and filling a slot never raises a limit and never skips a test.
- The owner decided on 2026-12-02 not to add deny rules for these four tools in `.claude/settings.json`. This file and the
  `AGENTS.md` mirror are the policy.

- The dispatcher's rules (start and slots, models, merge and close, the wake-up) are in [`dispatcher.md`](./dispatcher.md).

## 1. Allowed without asking

- Reading the repository, its docs, its CI results and its issues. `gh api` GET calls, and `gh api` search.
- Editing files on the session's own branch.
- Running npm scripts: install, lint, build, tests and `npm run precommit:checks`.
- Pushing to the session's own branch with `git push -u origin <branch>`. Retry network errors; never force-push.
- Merging the latest `main` into the session's own branch. Never rebase a shared branch.
- A comment on the session's own task issue, written under the templated-responses skill and ending with the Claude Code footer.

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

## 5. The hook that enforces part of the never-list

`scripts/permission-policy-hook.mjs` is a PreToolUse hook for the Bash tool, wired in `.claude/settings.json`
(issue `#696`, task N5 of `#407`). It uses no model, no network and no secret. Before a Bash command runs, it reads the command
as parsed (quotes, `$'...'`, `$(...)`, backticks, `bash -c`, `eval`, heredocs and the wrappers `env`, `sudo`, `timeout`, `xargs` are opened), so
the usual quoting does not hide an argument. Forms it cannot see through are listed under `notEnforced`. A match
with a rule below is denied with the reason written in the block. Everything else is silent and the normal permission flow
decides. The hook allows one command alone: a merge of a pull request in `allowedRepo` pinned to a full 40-character
sha, exactly `gh api -X PUT repos/<owner>/<repo>/pulls/<n>/merge -f merge_method=merge -f sha=<sha>`, optionally with
`--jq '.merged,.sha'`. The owner wants a merge after review to run without a prompt (2026-12-19). Any other text, a
space, quote or operator more, is not allowed by the hook. GitHub refuses the merge when the head is no longer that sha.

- Fail-safe: if this file or its block cannot be read, or the input is empty or not JSON, the hook warns on stderr, stays
  silent and exits 0. A bug in the hook never denies work.
- Every decision is one JSON line on stderr: tool, `deny`, `allow` or `silent`, rule id. The command text is never logged.
- Check one command without side effects: `node scripts/permission-policy-hook.mjs --dry-run call.json` (or the JSON on stdin).
- A rule changes only here, by the owner, in a pull request. Removing a rule from the block turns it off; the hook cannot
  widen the policy by itself.
- Turn the hook off: remove its entry from `.claude/settings.json`. Turn one rule off: remove it from the block.
- The hook entry has a 5 second timeout. A hook that fails or times out is not a deny.
- Not checked: whether hooks run inside cloud task sessions. A live check with one throwaway session is a separate step.

The block below is the only part the hook reads. The `check` names a function in the script. `notEnforced` lists what the hook
does not deny and why; those items stay in sections 2 and 3 as rules for the session.

<!-- permission-policy:begin -->
```json
{
  "version": 1,
  "allowedRepo": "Shaked/x-thread-draft-tool",
  "never": [
    {
      "id": "never-delete-branch",
      "policy": "3.10",
      "check": "delete-branch",
      "reason": "Policy 3.10: a task session never deletes a branch (git push --delete, a :branch refspec, or gh api DELETE on a branch or ref). Post `## Blocked on you` on the task issue and end with BLOCKED <reason>."
    },
    {
      "id": "never-other-repo",
      "policy": "3.4",
      "check": "other-repo",
      "reason": "Policy 3.4: a task session writes only in Shaked/x-thread-draft-tool: no pull request, issue, comment or new repository elsewhere. Reading another repository is allowed. Post `## Blocked on you` on the task issue and end with BLOCKED <reason>."
    },
    {
      "id": "never-secret",
      "policy": "3.8",
      "check": "secret",
      "reason": "Policy 3.8: a task session never creates, reads, prints or writes a secret (a token, a key, a password, a .env or key file, the whole environment). Use the tool that holds the secret; never show it."
    },
    {
      "id": "never-janitor-run",
      "policy": "3.2",
      "check": "janitor-run",
      "reason": "Policy 3.2: no real janitor run from a task session (starting a janitor workflow with gh workflow run or a workflow dispatch call). The read-only commands (janitor.mjs fetch and report, /janitor, /status) are allowed."
    }
  ],
  "notEnforced": [
    { "policy": "2 and 3.3", "what": "raising a limit or an npm audit gate, skipping a test", "why": "an edit that raises a number cannot be told apart from a safe edit without false denials; stays 'ask first'" },
    { "policy": "3.14", "what": "not denied by the hook: send_later, send_message, fire_trigger, create_trigger", "why": "owner decision of 2026-12-02: no deny for them; the rule is for the session" },
    { "policy": "3.1, 3.11", "what": "#391, #165 and dated holds", "why": "depends on issue text, not on a command" },
    { "policy": "3.7, 3.9", "what": "deleting retention data, backups, image copies; spending money", "why": "no command shape tells these apart" },
    { "policy": "3.12", "what": "adding or changing the owner label", "why": "needs the request body; stays a rule for the session" },
    { "policy": "3.10", "what": "git branch -D on a local branch", "why": "a local delete is not the remote branch the rule protects" },
    { "policy": "3.2", "what": "a janitor workflow started by its numeric id", "why": "the id does not say which workflow it is; the file name and the workflow name are checked" },
    { "policy": "3.8", "what": "a command piped or fed into a shell (echo '...' | bash, bash <<< '...', a heredoc into bash), node -p process.env, cp or tee of a .env file", "why": "the text is not a command until run; checking it would deny normal work" },
    { "policy": "3.4", "what": "a pull request made from a clone of another repository (cd /tmp/other && gh pr create), an exported GH_REPO, GraphQL mutations", "why": "the target repository is not in the command text" },
    { "policy": "3.8", "what": "sudo -E swallowing the next word, cd ~/.config/gh && cat hosts.yml", "why": "the hook reads one command at a time and does not follow directory changes or every wrapper option" },
    { "policy": "3.10", "what": "curl -X DELETE on the GitHub API with a token", "why": "the token comes from a variable the hook cannot read" }
  ]
}
```
<!-- permission-policy:end -->

## 6. The read-only allow hook (stack member `permissions`)

The plugin `permissions@shaked-plugins` adds a PreToolUse hook that lets a call run without a prompt only when it is
read-only: one plain git read, a `gh api` GET, a file read inside the repository (`ls`, `cat`, `head`, `tail`, `wc`, `stat`,
`du`, `find`, `grep`). It never allows a database call: Claude never connects to or queries a project database (no SQL or
database connector tool, no database client, no connection string). A database read or write is a checked-in script that runs
in CI/CD or a job, and Claude reads that run's output. `.claude/settings.json` denies the Neon tools and the database clients
(`permissions.deny`), and `.claude/permissions.json` has no `sql` key (removed 2026-12-19; it replaced the database reads
allowed on 2026-12-18). The hook never denies and never allows a never-list case. On Bash calls the hook in section 5 still
runs and its deny wins. `.claude/permissions.json` changes only by the
owner's pull request. Turn it off: set `permissions@shaked-plugins` to `false` in `.claude/settings.json`.
