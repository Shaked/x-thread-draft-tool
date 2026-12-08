Executor: Opus. Validator: Opus (a second Opus subagent, separate from the executor). Read docs/operations/weekly-review.md and .claude/skills/product-care.md first.

## Goal
Keep the skill facts and the pinned versions current. Check them against their sources, update only what you checked, and open pull requests only for what changed since the last review.

## Done when
1. Check the facts in the skill against their sources and update only what you checked, with the source and the date.
2. Open at most 3 PRs, one theme each.
3. Merge only what docs/operations/weekly-review.md lets an agent merge; label everything else `owner`.
4. Post the Handoff (template: .claude/skills/reply-style/templates/handoff.md).
5. Close this issue when done. If nothing changed, close it with the comment "nothing to improve".

## Files
- `.claude/skills/product-care.md` and the other skill files whose facts you checked; the rules are in `docs/operations/weekly-review.md`.

Changes since the last review are listed below.
