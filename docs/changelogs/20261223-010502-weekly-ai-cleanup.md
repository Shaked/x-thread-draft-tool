# The code gets a cleanup every week

- Once a week Claude looks for unused, repeated and needlessly complicated code, and proposes at most three small cleanups.
- Nothing is removed until Shaked approves it.

Area: Docs
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1031
Screenshot: not needed, a docs change with no page change

## Technical details

New skill `.claude/skills/ai-cleanup/SKILL.md` (`/ai-cleanup`). It starts the existing cleanup check and follows `docs/operations/cleanup-review.md`, which now allows a weekly run and simpler product code. The workflow keeps no `schedule:` trigger.
