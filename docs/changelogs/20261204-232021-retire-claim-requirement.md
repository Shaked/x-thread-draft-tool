# Requirements check no longer tracks CLAIM comments

- The weekly requirements check no longer flags tasks that post no CLAIM comment. Shaked dropped that comment on 2026-12-04.
- The CLAIM row stays in the requirements list as retired, so nothing else reuses its id.

Area: Docs
Link: https://github.com/Shaked/x-thread-draft-tool/pull/827

## Technical details

- `docs/operations/requirements.md`: R3 is a retired row (`retired` field, measure and floor null). No other row changed.
- `scripts/requirements-drift.mjs`: `claimsMissing`, `hasClaim` and the per-issue CLAIM reads are removed. A retired row is never a finding; `parseRequirements` rejects a retired row with a measure or floor.
- `tests/unit/requirements-drift.test.js`: R3 assertions now check the retired state; new tests for a handoff with no CLAIM and for the retired-row check.
