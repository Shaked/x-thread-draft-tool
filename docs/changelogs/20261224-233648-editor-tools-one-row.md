# The editor's tools sit on one row on a phone

- On a phone, Mark words and Check rules are two equal buttons on one row above the posts, in line with the title.
- The lock button is an icon at the end of that row, and it is last on a computer too.
- Both buttons have an icon, and on a phone the posts start right under the row, so the first post shows in full sooner.

Use: Open a draft on your phone and look at the row under the title.
Area: Editor
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1086

## Technical details

Implements #1053 Task 7 (a fix to the row its button sits in). Asked by Shaked on 2026-12-24: on a phone the row wrapped, "Mark words" fell to a second line at the screen edge, and the gaps were uneven. `ModeBody` in `src/components/MarkView.jsx` draws `.editor-tools` (one flex line, the page gutter under 768 px) in place of an `Inline` that wrapped; the order is Mark words, Check rules, Lock. Under 768 px the Lock button hides its text (`LockDraftButton.css`) and carries its name in `aria-label` and `title`. Second pass, same day (Shaked: "can be farther improved"): the icons `marker` and `rules` (`src/ui/Icon.jsx`, hidden under 360 px where the labels fill the row), the "Compose thread" heading is for screen readers only under 768 px, and the header's margin under the title is one step on a phone, so the first post starts 76 px higher at 390 px. Measured at 320, 375 and 390 px: one line, every target 44 px high, no sideways scroll. Test: `tests/e2e/writing-rules.spec.ts` measures the row at 320 and 390 px. Pictures: `docs/screenshots/ui-editor-tools/`.
Screenshot: ![The editor's tools row at 390 px](img/20261224-233648-editor-tools-one-row.png)
