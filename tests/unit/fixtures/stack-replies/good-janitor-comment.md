Nothing needed from you.
- The weekly janitor read the open issues and changed nothing: checked.

<details><summary>Janitor report, pass 1</summary>

Reply style: not checked (set `replyLint` in .claude/task-janitor.json).

Task janitor report, 2026-11-25: 15 open issues read, 16 findings. Read-only: nothing applied.

Each fix ends with who acts: `allowed` (the agent may apply it), `dispatcher` or `owner`.

### Shipped but open
- #15 (`E10` task `A5` shipped thing): the last HANDOFF says done and has RELEASE; PR #50 (feat shipped thing `A5`) is merged.
  Fix: Read the HANDOFF, check its Done section, then close as completed. `allowed`
- #20 (Fix the broken widget icon): merged PR #51 (fix widget icon) names it, and no done HANDOFF exists.
  Fix: Read the PRs and the issue; close it, or write in the issue what is left. `dispatcher`

### Duplicates and overlap
- #11 (widget table and its route) and #12 (widget table and its route) have the same title.
  Fix: Read both; if the bodies match, close #12 as a duplicate of #11 with a comment. `allowed`
- #11 and #22 (report page for widgets) are in different epics and both name `/api/widgets`.
  Fix: Dispatcher decides: keep both in this order, merge them, or close one. `dispatcher`

### Dependencies
- #18 (uses the export) depends on #40 (`E10` task `A0` old plan), closed as not planned.
  Fix: Replace or drop that dependency. `dispatcher`
- #18 names `A2` in "Depends on" without its number.
  Fix: Add `Depends on: #19`. `allowed`
- #19 (export the widgets) says it goes before #22, and #22 has no `Depends on: #19` line.
  Fix: Add `Depends on: #19` to #22. `allowed`
- 2 tasks without held wait for open dependencies; the dispatcher skips them until those close.
  Fix: None. `dispatcher`
- Dependency cycle: #13 (`E10` task `A3` first half) -> #14 (`E10` task `A4` second half) -> #13.
  Fix: Read the tasks and remove the wrong "Depends on" line. `dispatcher`

### Stale and orphaned
- #16 (old idea nobody touched): no activity for 85 days.
  Fix: Check it is still wanted; close only finished or replaced work. `dispatcher`
- #17 (held with no question) is labelled `held` and names no owner question.
  Fix: Say in the issue what it waits for. `dispatcher`
- #21 (claimed long ago): the CLAIM heartbeat is older than 3 hours and has no RELEASE.
  Fix: Dispatcher watchdog: check the session, then resume or release. `dispatcher`
- #23 (`E10` task `A10` no parent) is a task with no parent epic.
  Fix: Add it to its epic as a sub-issue (the dispatcher picks the epic). `dispatcher`

### Limits
- #10 (Epic widgets issue) has 95 of 100 sub-issues.
  Fix: Plan a follow-up epic. `dispatcher`

### Labels
- #20 has no label.
  Fix: Add the label `task`. `allowed`
- #22: the body says `held` but the label is gone; the body still names an owner question.
  Fix: Check the answer is recorded in the epic; if not, ask the owner. `owner`

### Reply style
- None found.

### Valid order of open tasks
```text
#11 #12 #15 #16 #17 #19 #21 #22 #23 #18
In a cycle or waiting on one, left out: #13 #14
```

</details>

---
_Posted by the weekly janitor workflow (no model)._
