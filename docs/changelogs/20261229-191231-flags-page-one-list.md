# The feature flags page keeps its look

- The feature flags page shows the same sections, words and choices, now made from one list.

Area: Admin
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1179

## Technical details

Nine hand-written sections in `AdminFlagsPage.jsx` are now one table and one function. A new flag needs one line.
`tests/unit/AdminFlagsPage.sections.test.jsx` checks the order, words, choices and layout of every section.

Screenshot: ![The Top bar, Marks and Mark brush sections on the admin flags page, at 390 px](img/20261229-191231-flags-page-one-list.png)
