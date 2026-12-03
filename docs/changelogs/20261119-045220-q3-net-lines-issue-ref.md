# Net-lines check accepts issue references

- The net-lines check now also accepts a pull request body that says it implements a task of an issue.
- Plan references still work, and unit tests cover the new form and bad forms.

Area: Docs
Link: https://github.com/Shaked/x-thread-draft-tool/pull/168

## Technical details

# Q3: net lines accepts issue references

- `scripts/net-lines.mjs` now also accepts a pull request body that says `Implements #<issue> Task <n>` (issue #159, epic #155). Plan references still work. Added unit tests for the new form and for bad forms.
