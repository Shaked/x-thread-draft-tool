# Checked dependency updates go live by themselves

- The daily check now merges a dependency update when its tests are green and a separate review passed.

Area: Docs
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1142

## Technical details

`docs/operations/daily-check.md`, section "Merging": pull requests of Dependabot follow the shared default of Shaked/shared-board#39. The rules for the run's own pull requests are unchanged.
