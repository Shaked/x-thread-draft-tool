# See which drafts have marks to fix

- Your draft list shows how many marked words each draft still has, beside its title.
- AI apps see the same number in their list of your drafts, in English and Hebrew.

Use: Mark a few words in a draft, then go back to your draft list.
Area: Drafts
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1004

## Technical details

Implements docs/plans/draft-marks.md Task 8: while the `marks` flag is on for the account, every draft of `GET /api/drafts` (full and `view=summary`) has `mark_count`, its open marks, from a count subquery in the list's one statement (`server/routes/drafts.js`; the query budget stays at 2); with the flag off the key is absent. View-as sees the count only (`server/view-as-redact.js`). `list_drafts` adds " · <n> marks to fix (<n> סימונים לתיקון)" after a row's state (`server/mcp/render/markdown.js`), and the web app's list shows a badge "<n> marks" (`src/components/DraftList.jsx`); a draft with no marks shows nothing.

Screenshot: ![The draft list at 390 x 664 with a 3 marks badge and a 1 mark badge beside two titles, and no badge on a draft with none](img/20261219-184224-marks-draft-list-counts.png)
