---
name: ai-cleanup
description: Remove what AI-written code leaves behind in this repository (dead code, duplication, needless comments and complexity, repeated tests, stale docs) and open at most 3 small pull requests for Shaked. Use for the weekly cleanup run, for /ai-cleanup, and when asked to clean up AI code or slop.
---

# Skill: AI cleanup (weekly, or on demand)

The rules are in `docs/operations/cleanup-review.md`: what may go, what is never touched, the evidence each removal
needs, and the size limits. Read it in full first. This skill only says how one run goes from start to end. Where the two
differ, that file wins.

`/ai-cleanup look` stops after step 3: it lists the candidates and writes nothing on GitHub.

## 1. Get the task issue

1. Get the full history, or `git log --follow` hides regression tests: if `git rev-parse --is-shallow-repository` says
   `true`, run `git fetch --unshallow origin`. Then `git fetch origin main --tags`. If that fails, remove no test in this run.
2. List the open issues with the label `cleanup`. If one is open and its newest "Cleanup run started" comment, or a push to
   a `claude/cleanup-` branch, is less than a day old, another session works on it: say so and stop. Touch nothing.
3. List the open pull requests that have the label `cleanup-pr` or a branch that starts with `claude/cleanup-`. This run
   may open only as many as keep the total at 3 or fewer. First finish those without the label, left by an interrupted
   run (section 4: CI, validator, label). If 3 are open after that, name them in the report and stop.
4. If a `cleanup` issue is open, take it. If none is open, start the check. It costs no tokens and opens the issue only
   when something changed since the last run:
   - `gh api -X POST repos/Shaked/x-thread-draft-tool/actions/workflows/cleanup-review-daily.yml/dispatches -f ref=main -F 'inputs[dry_run]=false'`
   - Find the `workflow_dispatch` run created after that call, wait for it to finish (about a minute), then list the open
     `cleanup` issues again.
   - No issue, and the run's log says `no changes` or `only changelog changes`: report that in one line and stop.
   - Run failed, or no issue for another reason: report the failed step and stop. Do not make the issue by hand.
5. Read the range from the log of the run that opened the issue (its job log prints `opened <issue address>`). The line
   `head <sha>, last <sha>` gives the head and the base. If the log is gone, use the range in an earlier start comment.
6. Comment on the issue, also when you take over an old one: "Cleanup run started, range `<base>..<head>`".

For `look`, do only step 1. The range is `cleanup-review-last..origin/main`.

## 2. Measure

`npm ci`, then keep the output of `npm run slop`, `npm run knip`, `npm run dup`, `npm run test:unit` and
`npm run test:budget`. These are the "before" numbers. CI already keeps `slop` and `knip` clean, so most findings come from reading.

## 3. Find candidates

The issue shows only the first 30 commits and 100 files. Take the full list from `git diff --numstat <base> <head>`, largest
changes in `src/`, `server/`, `api/` and `tests/` first. Read each file with its callers and its tests. Look for:

- **Dead**: a branch no caller can reach, a parameter every caller passes the same way, a feature flag whose choice is
  recorded as final, a helper left after a rewrite.
- **Duplicated**: a new helper that repeats one in `src/utils/`, `src/ui/` or `server/`; the same block in two files (`npm run dup`).
- **Needless complexity**: a wrapper that only calls one function, a check for a case the caller already excludes, an
  option nobody sets, a `try` that only rethrows.
- **Comments**: a comment that repeats the line below it, tells the history of the change, or names a finished task.
  Keep a comment that gives a reason, a limit or a warning.
- **Tests and docs**: as the rules file defines them.

`knip` reports only unused files, exports and dependencies. For other dead code use the evidence for "Simplified code"
in the rules file, plus a search that shows every caller.

Write each candidate with its file, its evidence and the lines saved. Drop it when the evidence is missing. Prefer few
clear wins to many small edits: a pull request that Shaked has to puzzle over costs more than the lines it removes.

## 4. Open the pull requests

Follow "Steps of one run" in the rules file: one theme per pull request, the evidence and both sets of numbers in the
body, a changelog file, then a separate Opus validator on the final head, then the label `cleanup-pr`. Do not merge.
Name each branch `claude/cleanup-<theme>-<date>`. Read CI on the final head before the label, and wait for it: the run is
not finished while a check is pending. Fix a red check that the change caused, or close the pull request.

## 5. Finish

Post the Handoff on the issue and close it, also when the answer is "nothing to clean". Put the unread parts of the range,
anything left alone on purpose and the Models section in the collapsed Handoff. The next run does not list that range again.

If Shaked needs to merge several pull requests, give each one a numbered action with its name and link on that line.
Otherwise open with `Nothing needed from you.` when no action remains. Use up to three checked result lines with no
result heading. Name what each pull request removes and the lines saved. Keep the separate chat report within five lines.
Run [the owner reply checks](../../../docs/operations/reply-style.md#before-posting) on the final GitHub text including the footer.
