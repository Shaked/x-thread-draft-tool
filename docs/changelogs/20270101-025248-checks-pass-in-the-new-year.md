# Checks of a change pass in the new year

- The checks of each change work again from the first of January.

Area: Speed
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1201

## Technical details

`tests/api/admin-delete.test.js` seeded a `judge_calls` row with the fixed day 2026-12-24. The clean-up in `server/oauth/tokens.js` deletes such rows after 8 days, so from 2027-01-01 the row was gone before the test counted it, and the unit tests were red on every branch. The row now has the current day. The app did not change. With the clock 60 days ahead, no other test fails because of a fixed day.
