# The speed alarm ignores waiting in line

- The alarm goes off only when the checks themselves are slow, not when many changes are checked at the same time.
- The time spent waiting is still shown, in its own column.

Area: Speed
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1038
Screenshot: not needed, only a measuring script changed

## Technical details

`speed-metrics.mjs` measures CI and smoke as the longest chain of jobs, from each job's start to its end. The time from a job's creation to its start is queue time, as `docs/plans/speed.md` section 1 says. Limits are the same. The per-merge gate stops reading merges at the one that ends the streak.
