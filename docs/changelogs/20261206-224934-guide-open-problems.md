# The style guide no longer lists two fixed problems as open

- The style guide's list of open problems now names only problems that are still open: the logo and the spacing items are gone, because both were fixed on main.

Area: Docs
Screenshot: not needed, a docs change with no page change
Link: https://github.com/Shaked/x-thread-draft-tool/pull/PENDING

## Technical details

- `.claude/skills/ui-design.md`: removed the logo and Spacing items from "Where main breaks these rules". The Copy item stays.
- `docs/plans/ui-design-system/tokens.css` line 148: the proposal's `--card-pad` from 768 px is `var(--space-4)`, the value `src/styles/tokens.css` uses. No token in `src/` changed.
