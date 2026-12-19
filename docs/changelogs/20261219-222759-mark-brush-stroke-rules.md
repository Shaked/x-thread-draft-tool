# Rules for marking words with a stroke

- The rules that decide what a finger stroke across words will mark are written and tested, ready for the brush.
- Two marks of the same colour that start at the same word now always show in the same order.
- Nothing changes on screen yet.

Area: Editor
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1010

## Technical details

Implements docs/plans/draft-marks-brush.md Task 2: `src/utils/markStroke.js` (`strokeRange`, `strokeOutcome`, `applyOutcome`, `onTop`), `MarkedText` and `markTap` share `onTop` in place of their own copies of the tie rule (same start: the shorter mark shows; same range: the later `created_at`, a mark with none counts as the newest; then the later in the list), and `useMarks.merge(id, range, absorb)` writes a join as one queue job (the keeper's `PATCH`, then one resolve of the absorbed marks) plus `clearQuietly(id)`, which `createNow`'s cancel path now uses. `remove` of a keeper with a waiting merge clears the absorbed marks with it. No route, MCP or database change.

Screenshot: ![Mark mode at 390 x 664: "Two marks" in one colour is drawn over "Two marks start at" in another, because the shorter mark that starts at the same word shows on top](img/20261219-222759-mark-brush-stroke-rules.png)
