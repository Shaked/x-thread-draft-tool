# Phone screenshots now use the iPhone screen size

- Phone pictures of a page are taken at 390 x 664, the size the design guide measures, without any extra step.

Area: Docs
Link: https://github.com/Shaked/x-thread-draft-tool/pull/PENDING
Screenshot: not needed, a script change with no page change

## Technical details

- `scripts/ui-shot.mjs`: `viewportFor(width, height)` is the pure choice of screen size. Under 800 px wide it is 390 x 664 by default; a wider screen stays 800 high. The new `--height <px>` option sets the height for one run (200 to 4000).
- `tests/unit/ui-shot.test.js`: the default height, the desktop height, the override and a bad `--height` value.
- `.claude/skills/ui-debug/SKILL.md`: names the new default and the option.
- Full-page pictures are unchanged: the script still takes every shot with `fullPage: true`.
