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

1. List the open pull requests with the label `cleanup-pr`. They still wait for Shaked. This run may open only as many as
   keep the total at 3 or fewer. If 3 are open, name them in the report and stop.
2. List the open issues with the label `cleanup`. If one is open and its last CLAIM is missing, released or older than a
   day, take that issue. If another session holds it, stop and say so.
3. If none is open, start the check. It costs no tokens and opens the issue only when something changed since the last run:
   `gh api -X POST repos/Shaked/x-thread-draft-tool/actions/workflows/cleanup-review-daily.yml/dispatches -f ref=main -F 'inputs[dry_run]=false'`
   Wait for that run to finish (about a minute), then list the open `cleanup` issues again.
4. Run succeeded and still no issue: nothing changed. Report that in one line and stop. Run failed: report the failed step
   and stop. Do not make the issue by hand.
5. Comment `CLAIM` on the issue, with the branch prefix `claude/cleanup-`.

For `look`, skip this section and read the commits since the tag `cleanup-review-last`.

## 2. Measure

`npm ci`, then keep the output of `npm run slop`, `npm run knip`, `npm run dup`, `npm run test:unit` and
`npm run test:budget`. These are the "before" numbers. CI already keeps `slop` and `knip` clean, so most findings come from reading.

## 3. Find candidates

Start with the files in the issue, largest changes first. Read each file with its callers and its tests. Look for:

- **Dead**: a branch no caller can reach, a parameter every caller passes the same way, a feature flag whose choice is
  recorded as final, a helper left after a rewrite.
- **Duplicated**: a new helper that repeats one in `src/utils/`, `src/ui/` or `server/`; the same block in two files (`npm run dup`).
- **Needless complexity**: a wrapper that only calls one function, a check for a case the caller already excludes, an
  option nobody sets, a `try` that only rethrows.
- **Comments**: a comment that repeats the line below it, tells the history of the change, or names a finished task.
  Keep a comment that gives a reason, a limit or a warning.
- **Tests and docs**: as the rules file defines them.

Write each candidate with its file, its evidence and the lines saved. Drop it when the evidence is missing. Prefer few
clear wins to many small edits: a pull request that Shaked has to puzzle over costs more than the lines it removes.

## 4. Open the pull requests

Follow "Steps of one run" in the rules file: one theme per pull request, the evidence and both sets of numbers in the
body, a changelog file, then a separate Opus validator on the final head, then the label `cleanup-pr`. Do not merge.
Read CI on the final head before the label. Fix a red check that the change caused, or close the pull request.

## 5. Finish

Post the Handoff on the issue and close it, also when the answer is "nothing to clean". Report to Shaked in at most five
lines: each pull request with what it removes and the lines saved, then what was left alone on purpose, if it matters.
