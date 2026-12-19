# Plan: a finger brush for mark mode, and removing one word from a mark

Owner: Shaked. Planner: Opus, 2026-12-19. Status: planned (Task 0). Design check: done on 2026-12-19, before Task 1, by the design role (fable, `.claude/rules/stack-models.md`); its changes are the "Design review (fable)" lines in section 11. Builds on `docs/plans/draft-marks.md` (Tasks 0 to 9 merged, `main` at bb5bc79); "the marks plan" below means that file, and "M3.3" means its section 3.3.
Roles (`.claude/rules/stack-models.md`): planner Opus; design check fable (done 2026-12-19; its changes are under "Design review (fable)" in section 11); executor Sonnet, effort high, one task per PR; validator Opus.
Each PR body says `Implements docs/plans/draft-marks-brush.md Task <n>`, which the net-lines rule needs.

## 1. Goal

His words (2026-12-19, lightly cleaned):
- "Currently I can only pick one word at a time. I also want to use a marker: I choose the colour, then I move my finger on the screen and it marks constantly until I lift the finger. If I continue, I can mark more parts. So it's not all or nothing or just one word, like a brush, but with a finger."
- "If I want to add text on top of that, clicking on something already marked should allow me to do that."
- "If I want to remove something I marked because it's irrelevant, when I click on it I can remove that word."

Done means:
1. In mark mode, with a colour chosen, he puts a finger on a word and slides it sideways across the text: every word from the first one to the one under the finger takes the colour while the finger moves, and lifting the finger saves it as one mark. A short stroke on one word marks that word. Another stroke marks more. A stroke next to or over a mark of the same colour joins it. The text looks the same after the lift as it did under the finger (I-B9).
2. A vertical swipe still scrolls the page, as today, also when it starts on the text. A touch that does not start sideways never paints (3.3).
3. A tap still does exactly what M3.3 says. A tap on a marked word opens the mark dialog, where he writes a note ("add text on top"): built in the marks plan Task 5, kept as it is.
4. In that dialog, opened by a tap on a word, "Remove word" takes that one word out of the mark: from either end the mark gets shorter; from the middle it becomes two marks with the same colour and note.
5. AI apps see marks exactly as today: a stroke makes an ordinary mark, a split makes two. No REST, MCP or database change.
6. Everything is behind a new flag, `mark_brush` (section 5). With it off, mark mode is what `main` has now.

## 2. Non-goals
- No eraser tool or erase brush (no room for a sixth control in the toolbar at 320 px, section 3.8; "Remove word" covers the owner's ask). A later task if Shaked asks.
- No "Brush" switch in the first version: the direction of the first movement decides (3.2). The switch is the fallback of R1, designed there, built only if a phone check fails.
- No coach mark, tour, tooltip or banner that teaches the swipe: the hint line under the colours says it (3.8), and a `Banner` is never for a tip (ui-design).
- No repainting: a stroke never changes or clears a mark of another colour (3.4).
- No auto-scroll at the screen edge while a stroke runs. A stroke never leaves its post, and a post that does not fit on the screen is marked in two strokes that join (3.4, rule 2).
- No brush in edit mode: edit mode keeps native selection and "Mark text" (M3.4).
- No long press, no double tap, no two-finger gestures of our own (3.2).
- No haptics: iOS Safari has no Vibration API (not checked on a device), so it would work on one of Shaked's phones only.
- No change to the REST routes, the MCP tools and their texts, the database, the client matrix or the capabilities table (section 4).
- No undo in the first version. A wrong new mark is one tap and "Remove mark" away, a wrong join is taken back with "Remove word", and a removed word comes back with one tap on it (as in the marks plan, R11 there). An Undo needs a place the screen does not have: the toolbar is full at 320 px, a toast after every stroke would cover the text while he marks, and `Toast` has no action. A later task if Shaked asks after the phone try.

## 3. UX spec

### 3.1 Where it shows
- The brush and "Remove word" exist only when both hold: mark features are available (`marksAvailable` of `src/utils/useMarkMode.js`, M3.1) and `user.flags.mark_brush === 'on'`. `useMarkMode` answers this as `brush` (a boolean); `ModeBody` passes `mode.brush` to `MarkView`.
- Otherwise mark mode is the `main` one: `touch-action: manipulation` on the text, no pointer handlers, no `touchmove` listener, the hint "Tap words: <UI label>", no "Remove word" (I-B6).

### 3.2 Telling a stroke from a scroll (the decision)
The text of each post (`.marked-text`) gets the class `marked-text--brush`, which sets `touch-action: pan-y pinch-zoom` in place of `manipulation`. Nothing else on the page changes.
- **What it does:** the browser may still pan vertically and pinch-zoom for a touch that starts on the text, but never pans horizontally and has no double-tap zoom (so taps keep no delay, as `manipulation` gave). A finger that first moves sideways belongs to the page: the browser does not scroll for it and sends every `pointermove` until the finger lifts, in any direction, including down to the next line. A finger that first moves up or down scrolls as today, and the browser sends `pointercancel` to the page, which drops the stroke (I-B4).
- **Our own sideways rule, on top of the browser's:** a browser gives the page every touch that starts more sideways than up or down, which includes a diagonal thumb scroll. Such a touch would paint every line the thumb passes. So a touch or a pen paints only when its first 12 px are clearly sideways (3.3: at least twice as far sideways as up or down). A diagonal start does nothing: no paint, and no scroll either, because the browser gave it away. The person scrolls again, straighter; a dead touch costs nothing, a four-line mark by accident costs a tap and "Remove mark". A mouse has no scroll to mistake, so the rule is for touch and pen only.
- **Direction-neutral (Hebrew first):** "sideways" is `Math.abs(dx)` against `Math.abs(dy)`: a stroke to the left (Hebrew, forwards) and a stroke to the right are the same to this rule and to `touch-action`. No brush code reads `dir`, compares x positions to order words, or names left or right; which word comes first is decided by text offsets only (3.3, I-B10).
- **Why this and not a toggle or a long press:**
  - Lines of text run sideways, in Hebrew and in English, so a stroke along a line starts sideways; scrolling starts up or down. The direction of the first few pixels already says which one the finger means, so no extra step is needed. This is what he asked for: choose the colour, then move the finger.
  - A "Brush" toggle with `touch-action: none` (or `pinch-zoom`) would stop one-finger scrolling on the text, which covers most of a phone screen; scrolling would need the 16 px gutters or a two-finger pan we would have to build (no momentum). It is a mode inside a mode, and one more control does not fit the toolbar at 320 px (3.8).
  - A long press (about 300 ms before the stroke starts) is slow for a "marker", is hard to discover, and on iOS a held finger is where the callout and the haptic menu live.
  - The default can be wrong on a real phone (R1). The fallback is designed and ready: the "Brush" switch of R1, built only if a phone check of Task 3 fails. The tap path works whatever happens.
- **Guard while a stroke runs:** `MarkView` adds one `touchmove` listener on its root with `{ passive: false }` (React's own touch listeners are passive), only while `brush` is on. It calls `preventDefault()` only while a stroke has started (3.3), so a browser that does not lock the direction cannot start a scroll in the middle of a stroke. It does nothing to other touches, so scrolling is not held back.
  - The root listener alone is not enough: Touch Events keep their target, the node the touch started on, for the whole touch, and the first preview render can replace that node (`MarkedText` keys a run of word spans and a `<mark>` by the same offset, so a word that becomes marked is a new element and the old span leaves the document). A touch on a detached node no longer bubbles to the root. So on `touchstart` (with `brush` on) `useBrush` also adds a `{ passive: false }` `touchmove` listener to `event.target` itself, with the same rule, and removes it on `touchend` and `touchcancel` of that touch. The root listener stays for touches whose node is never replaced.
- **Two fingers:** a second pointer that goes down during a stroke cancels the stroke (nothing saved, the preview goes) and leaves the pinch to the browser.
- **Screen edges:** iOS Safari and Android use a sideways swipe from the screen edge for Back (and Forward). The text sits at least 32 px from each edge on a phone (the 16 px gutter of `.mark-view` and the 16 px `--card-pad`, by the tokens; Task 3 measures it), so a stroke never starts in that zone. A Hebrew line starts at the right edge and an English one at the left, so both edges count. A stroke may also be drawn towards the edge (start inside, end on the edge word: the range is the same in either direction, 3.3), which no Back gesture takes. Not checked on a device (R2).
- **Mouse (desktop):** a press of the main button (`event.button === 0`) on the text and a drag is a stroke, in any direction; a click is a tap. `user-select: none` is already set, so no text selection starts. Any other button is ignored. Scrolling with a wheel or a trackpad is not affected.
- **Pen:** as a finger (`pointerType === 'pen'`).

### 3.3 How a stroke runs (`src/utils/useBrush.js`, used by `MarkView`)
- **Down:** `pointerdown` inside the text of a post (`.marked-text` inside `[data-post]`) records the pointer id, the post, the point, and the word under it when there is one (`[data-start]`, M3.2, a space span counts as its word). Nothing shows yet; this may still be a tap. There is no pointer capture at `pointerdown`: under Pointer Events 3 the `click` goes to the capture target, so a capture there would send a tap's `click` to the root, where `MarkView`'s `event.target.closest('[data-start]')` finds no word and the tap does nothing.
- **Capture:** at the moment the stroke begins (the rule below), and synchronously in that `pointermove` handler, before the first preview render, `MarkView` calls `setPointerCapture(pointerId)` on its own root, so the moves and the lift reach it also outside the post. The hit-test below never reads `event.target`. The `click` a browser may send after the stroke then lands on the root, and is swallowed (Lift). A tap never sets a capture, so its `click` keeps the word span as its target.
- **The stroke begins** at the first `pointermove` that is 12 px or more from the down point (`START_PX`), when the move so far is sideways: `Math.abs(dx) >= 2 * Math.abs(dy)` (`SIDEWAYS`) for a touch or a pen; a mouse needs only the 12 px. A touch or pen that is 12 px away and not sideways is dropped: it paints nothing until it lifts (3.2). Both numbers are constants in `useBrush.js` and starting values: a change after Shaked's phone try is a deviation line, not a new plan.
- **The first word** is the word under the down point. Lines are 36 px apart (18 px text, line height 2) and a word's tap area is lower than that (the letters and 4 px of padding above and below; not measured), so a finger can land between two lines: then the first word is the first word the finger reaches after the stroke began. A stroke needs no second word: a short stroke along one word marks that word (a brush that did nothing on the first word he tried would look broken).
- **Hit-test:** each `pointermove` of that pointer is read once per animation frame (the latest position wins): `document.elementFromPoint(clientX, clientY)?.closest('[data-start]')`. A span of another post, a point between lines, under the sticky header or the bottom bar, or outside any text gives nothing, and the stroke keeps the word it had. `caretPositionFromPoint` is not needed: the spans already carry the word offsets, which are UTF-16 code units of the post text from `wordsOf` (M3.3), so a stroke never cuts a word, an emoji or a surrogate pair (I8).
- **While it runs:**
  - the range is from the first word to the word under the finger, in text order: `start` is the smaller of the two starts, `end` the larger of the two ends. Sliding back makes it shorter again, as a native selection does, so an overshoot is fixed before lifting (there is no undo). The finger may pass the first word and go on the other way: the range is then from the word under the finger to the first word;
  - the range is the text's logical order, not the screen's, so in mixed Hebrew and English it can hold words that the screen shows elsewhere on the line. The preview shows exactly what will be saved (R9);
  - a range longer than 1000 UTF-16 units (the mark limit) is not taken: the preview stays at the last range that fit;
  - the preview is the stroke's outcome already applied, not the raw range: on every range change `MarkView` works out `strokeOutcome` (3.4) and passes `applyOutcome(marks, outcome, kind)` (pure, `src/utils/markStroke.js`) to `MarkedText` as its `marks`. `applyOutcome` answers the marks as they will be after the lift: `create` adds `{ id: 'preview', kind, start, end }` with no `created_at` (so `onTop` counts it as the newest); `merge` gives the keeper the joined range and leaves out the absorbed marks; `none` changes nothing. `MarkedText` gets no `preview` prop. The kind's own look, no new token, no transition and no animation. A word under a mark of another colour that starts later than the joined range keeps that mark's look while the finger passes, exactly as after the lift. So nothing on the screen changes when the finger lifts, and that stillness is the sign that it is saved (I-B9). Example (Codex, PR #1008): "one two three four", a mark of the chosen colour on "one two", one of another colour on "two three", a stroke on "three four": the joined range is "one two three four", which starts before "two three", so "two three" keeps its own colour over "two" and "three" during the stroke and after it; a raw-range preview would have shown "three" in the chosen colour and changed it at the lift;
  - the `touchmove` guard of 3.2 is on.
- **Lift (`pointerup`):** the stroke's outcome (3.4) is applied and the preview goes; the saved mark is drawn in its place at once (the write is optimistic, 3.5), so the paint stays. No toast and no sound on success; a failed write takes the paint away and shows the danger toast (3.5). The `click` that a browser may send after it (on the root, the capture target) is swallowed: `MarkView` ignores the first `click` after a stroke, and the next `pointerdown` resets that.
- **Cancel:** `pointercancel` (the browser took the touch for a scroll or a zoom, or the system took it), a second pointer, Escape during a mouse drag, the page becoming hidden, or mark features stopping: the preview goes and nothing is written (I-B4).
- **A pointer that lifts within 12 px of where it went down** is not a stroke. Its `click` is the tap of M3.3, by the code that runs today.
- A stroke can cross line breaks and empty lines inside its post (a line break between two words is fine, as in M3.3 rule 2). It never crosses into another post (I-B3).
- **Reduced motion:** the brush adds no motion (the paint appears with the frame, with no fade), so `prefers-reduced-motion` needs nothing new. The dialog keeps the `Dialog` component's own rules.

### 3.4 What a stroke does (pure `strokeOutcome` in `src/utils/markStroke.js`, unit-tested)
`strokeOutcome({ text, marks, range, kind })`, where `marks` are the drawn marks of the post (`ok` and `moved`, as `MarkView` gives `tapOutcome`) and `range` is the stroke's. Let *same* be the marks of the chosen kind that overlap the range or cover the word right before its start or right after its end (the neighbour words, as in M3.3 rule 2).
1. *same* is empty: `{ type: 'create', start, end }`. A new mark of the chosen kind on the range. For `note`, nothing is saved yet: the mark dialog opens on the range with the note focused (`openNew`, M3.3 rule 3), Save creates it, Cancel leaves nothing.
2. Otherwise the stroke joins them:
   - the *keeper* is the earliest (smallest `start`) mark of *same* that has a note, or the earliest of *same* when none has one;
   - every other mark of *same* with no note is *absorbed*: it is cleared and its range joins the keeper's;
   - a mark of *same* other than the keeper that has a note stays as it is, with its own range (a stroke never clears a note, I-B3);
   - the new range is from the smallest start to the largest end of the stroke, the keeper and the absorbed marks;
   - the answer is `{ type: 'merge', id: <keeper>, start, end, absorb: [ids] }`. For `note` too, with no dialog (as M3.3 rule 2).
3. The joined range would be longer than 1000: as rule 1, a new mark on the stroke's range (as a tap does when a grow would pass the limit, marks plan Task 5 deviation).
4. The joined range is the keeper's own range and nothing is absorbed (the stroke lies inside a mark of its colour): `{ type: 'none' }`, nothing is written.
- Marks of other kinds are never changed. Where the stroke overlaps one, both marks exist and both reach the AI app, each with its meaning. To change a mark's colour, tap it and pick another colour in the dialog.
- **Drawing (one rule for saved marks and the preview):** a piece of text under two marks shows the one that starts later (M3.2). Same start: the shorter one, so a mark inside another always shows and can be tapped. Same range: the one made later (`created_at`; a mark that has none yet, and the preview, count as the newest; then the later in the list). It is one comparator, `onTop(a, b)` in `src/utils/markStroke.js`, used by `MarkedText` (`markAt`) and by `tapOutcome` (`shownAt`), which each hold a copy of the rule today. Today a tie goes to the later mark in the list, and after a reload the list's ties are in the order of the marks' ids (`order by m.id` in `server/routes/marks.js`, then a stable sort by post and start), which is no order a person can see: without this rule a stroke that starts on the first word of another mark could change its look on the next reload.
- **A stroke over words that are already marked**, as the person sees it:
  - all of them in a mark of the chosen colour: nothing changes (rule 4);
  - some of them in marks of the chosen colour: those marks grow or join (rule 2);
  - words in a mark of another colour keep that colour while the finger passes and after the lift when that mark starts later than the joined range (the range the outcome saves: the stroke's own range for a new mark, the keeper's joined range for a join; not the stroke's range), or at the same word and is shorter. The new or joined mark holds them too, and its row under the post shows its whole quote;
  - exactly the range of another colour's mark: the new colour shows (it is newer), and the older mark stays in the list under the post, where its row opens it.
- Why join: one mark per phrase is what an AI app should fix as one piece, and it is how a tap grows a mark today (M3.3 rule 2), so the brush and the taps agree. "If I continue, I can mark more parts" is a second stroke: next to the first it joins it, elsewhere it is a new mark.
- Why the keeper is the first mark with a note: a note is the owner's own words, so the mark that carries one is the one that survives; the other notes are never dropped.
- Why no repaint: repainting would split or clear marks of another colour, with their notes, on a stroke that was only meant to add.

### 3.5 Writes per stroke (`src/utils/useMarks.js`)
- `create`: one `POST`, optimistic, as `create(spec)` does today (M3.3, "Writes are optimistic").
- `merge`: a new `merge(id, range, absorb)` of `useMarks`:
  - the screen shows the new range at once and hides the absorbed marks at once;
  - the keeper's queue (`queueOf(id)`) gets a set `absorb` beside its `range`. Each `merge` adds its ids to that set, so two strokes inside the 400 ms (or while the keeper's `POST` is in flight) send every absorbed id, not only the last stroke's;
  - each absorbed mark's own queue stops: its timer is cancelled (a grow waiting for its 400 ms is dropped), it is marked `dead` so no later job of it runs, and the keeper's job (below) waits for its `chain` before the resolve, so a `POST` already on the way finishes and its server id is known (`resolveId`). An absorbed mark whose `POST` failed has no server row: it is left out of the resolve (its rollback has already removed it from the screen);
  - the keeper's `PATCH` goes through its queue, as `grow` does (400 ms after the last change, only after its `POST` has answered, the latest range wins). The `PATCH` and the resolve are one job of that queue: `sendRange` (and `update`, when a dialog Save sends the keeper's range first) takes the queue's `absorb` set with its `range`, clears both, sends the `PATCH`, and once it has answered sends one `POST /drafts/:id/marks/resolve` with the server ids of the set. One job, because `busy()` reads the queues: with two jobs it would read false between them, and a poll answering then would bring the absorbed marks back. No toast on success;
  - any failure: the screen goes back to the server's state (the list is read again, so absorbed marks come back) and the danger toast of today: "Mark not saved. Check your connection." (or the server's words for a 403 or 409 with a code, marks plan Task 6).
- So a stroke makes at most one `POST`, or one `PATCH` and at most one resolve (I-B2). Existing routes only; the 100-mark limit is the route's (a `create` at 100 marks gets the 409 `too_many` words, as a tap does today).
- The poll (M3.7) already skips while a write waits or runs (`busy()`); nothing is written during the stroke, so a poll answer that lands during it only redraws the marks under the preview, and the outcome is worked out at the lift against the marks shown then.

### 3.6 A tap on a marked word (kept from the marks plan Task 5)
- Unchanged: a tap on a word inside a mark opens the mark dialog for that mark (M3.3 rule 1); the note is the "text on top". The dialog keeps its focus rule (M3.6: Save has the focus for a saved mark, so the keyboard does not cover the sheet; one tap on Note opens it). It stays so for a mark with no note too: the same tap is now also the way to "Remove word" and "Remove mark", which sit at the bottom of the sheet, where a keyboard that opened by itself would cover them. The note field is the first field of the sheet and one tap away.
- New, with `brush` on: the tap also tells the dialog which word was tapped. `tapOutcome` answers `{ type: 'open', id }` as today; `MarkView` calls `openMark(id, { word })` with the tapped word's offsets, and `MarksProvider` keeps the word in the dialog state, with the mark's range at that moment. A row of a marks list opens the dialog with no word (`openMark(id)`), and then there is no "Remove word".
- A stroke that starts on a marked word paints (3.4): only a tap opens the dialog.

### 3.7 Remove word (in the mark dialog)
- **Where:** one more dialog action, "Remove word", a secondary button (no `variant`), in this array order: "Remove mark", "Remove word", "Cancel", "Save". On phones the Dialog shows the last one on top (Save, Cancel, Remove word, Remove mark); from 600 px they sit at the inline end.
  - Not `danger-quiet`: two red text lines, "Remove word" over "Remove mark", 8 px apart at the bottom of the sheet are easy to mix up under a thumb, and "Remove mark" drops the note with no confirm. With a border, "Remove word" does not look like it. It is also not destructive in the style guide's sense: it removes no text and no note, and one tap on the word puts it back.
  - It acts at once, like the other actions of the sheet (Save, Cancel, "Remove mark"); what sits in the body (the note, the colour, the word buttons) waits for Save. A pending "Remove word" beside the word buttons would cost a third tap (Save) for what he asked to do "when I click on it", and a split has no quote to show while it waits.
  - **Sheet height:** the sheet of today is about 540 px high at 390 x 664 with a one-line quote (read off the Task 6 picture `docs/changelogs/img/20261219-171238-marks-list-word-buttons-dialog.png`, not measured in a browser). A fourth action adds 52 px (44 px and the 8 px gap) and a second quote line about 24 px: about 616 px of 664, so it fits without scrolling. Task 4 measures it. On a lower screen the sheet scrolls, as it does today with the keyboard open (`Dialog`'s own `overflow-y`).
- **When it shows:** the dialog was opened by a tap on a word (3.6), the mark is saved, the mark covers more than that one word, and the mark is still where it was when the word was tapped (a live update that moved it hides the button, as the word buttons' rule of marks plan Task 6 does).
- **What shows which word:**
  - the dialog's quote shows the tapped word in bold (`<strong>`);
  - the quote is cut to two lines (`.mark-dialog__quote`), and a stroke makes long marks, so the bold word could be past the cut. When the tapped word starts more than 24 UTF-16 units into the quote, the quote shown starts at the earliest word start that is at most 24 units before the tapped word's start, after "… " (U+2026 and a space): the bold word then starts on the first line at 320 px (about 32 characters fit a line of the quote there; an estimate). Pure `quoteAround(text, range, word)` in `src/utils/markStroke.js`, which answers `{ cut, before, word, after }`. With no tapped word the quote is as today;
  - a screen reader may not say bold, so the button's name carries the word: `Dialog` actions get an optional `ariaLabel` (passed to `Button`, one row in `docs/architecture/ui-components.md`), and this action has `ariaLabel: 'Remove word: <the word>'`. The name starts with the visible text (WCAG 2.5.3).
- **What it does** (pure `withoutWord(text, range, word)` in `src/utils/markStroke.js`): the words of the post inside the range, before and after the tapped word, decide it:
  - nothing before it: the mark now starts at the next word's start (trim);
  - nothing after it: the mark now ends at the previous word's end (trim);
  - words on both sides: two marks (split). The left one keeps the mark's id and is `[start, end of the word before]`; the right one is new, `[start of the word after, end]`, with the same kind and the same note (a `note` mark needs its note, and the request was about the whole phrase).
  - The spaces and the edge punctuation next to the removed word leave with it. A mark that starts or ends inside a word (made in edit mode) keeps its partial edge word.
- **Like Save:** it also sends what else the dialog holds (a new colour, the note, a range the word buttons grew), with the word taken out of that range, so nothing he typed is lost. As for Save, with "My note" chosen and an empty note it is disabled with the reason "Write a note first".
- **Writes:**
  - trim: one `PATCH` with `start`, `end` and `quote` (and `kind` or `note` when changed), through `update`, after the editor's flush, as the dialog's range `PATCH` does today;
  - split: first the `POST` of the right part (`createNow`), then the `PATCH` of the left part (`update`). A refused `POST` (the 100-mark limit, offline) changes nothing (I-B7). If the `PATCH` then fails, the new right mark is cleared at once with the resolve route (the quiet clear of Task 2), with no toast of its own, and the `PATCH`'s failure toast shows. The quiet clear also drops the right part from the screen's list and from `confirmed`, as `createNow` does for a cancelled note today; otherwise the reload that the `PATCH`'s rollback starts could answer before the resolve and show the right part again (also for a 404: the mark was cleared meanwhile, so its right part goes too). A `stale_text` answer to the split's `POST` shows the server's words, "The post text changed. Save, then mark again.", not the "Select the text again" words that `createNow` gives a selection (Task 4 adds an option for that).
  - With 100 marks on the draft a split cannot be saved: "Remove word" is disabled with the reason "At the limit of 100 marks" when the word is in the middle. The count is `store.marks.length`, every status (`ok`, `moved`, `stale` and `gone`), because the route counts every row of the draft. A trim is never disabled by the limit.
- **After:** the dialog closes and the neutral toast "Word removed" shows. No second confirm and no Undo: the dialog is the deliberate step, and the word comes back with one tap on it (a word next to a mark of the chosen colour grows that mark, M3.3 rule 2) or one stroke over the gap (3.4 rule 2 joins the two parts again when the right one has no note).
- **Why a dialog action and not an erase mode:** it is the owner's own words ("when I click on it I can remove that word"), it is a single tap with no drag (WCAG 2.5.1 and 2.5.7), it adds no control to a toolbar with no room (3.8), and the dialog already is where a mark is changed.

### 3.8 Copy and room
| Where | Text | Limit |
|---|---|---|
| Toolbar hint, `brush` on | "Swipe or tap words: <UI label>" | One line at 320 px. The longest, "Swipe or tap words: Rephrase like me", is 36 characters. Today's 25-character hint is about 176 px wide in the Task 5 picture (7 px a character), so 36 are about 253 px of the 288 px there are (an estimate; Task 3 measures it). If it wraps at 320 px, the text is "Swipe or tap: <UI label>" (30 characters), decided here so the task does not wait |
| Toolbar hint, `brush` off | "Tap words: <UI label>" (unchanged) | |
| Dialog action | "Remove word" (accessible name "Remove word: <the word>") | Button: verb first, 2 words |
| Quote cut before the tapped word | "… " before the first word shown | The character U+2026, not three full stops |
| Disabled reason | "At the limit of 100 marks" | |
| Toast after Remove word | "Word removed" (neutral) | |
| Admin flags page section | "Mark brush", description "Mark mode: swipe across words to mark them, and remove one word from a mark." | Section title 1 to 5 words; description at most 20 words |
- The toolbar line 1 is full at 320 px (220 px of swatches and about 61 px for Done in 288 px, M3.2), which is why the brush has no toggle and no eraser there.
- **How a first-time user finds the swipe:** the hint line is the only teaching, and it is always on the screen, right under the colours. "Swipe" comes first because it is the new and the faster way; "tap" stays because every tap still works. "Swipe" and not "drag" (which moves a thing) or "brush" (not a word for a finger). The hint does not say "sideways": text lines run sideways, and a stroke that starts down the page scrolls, which harms nothing.
- Every other text (failure toasts, the dialog, the list) is the marks plan's, unchanged. No Hebrew string in the web app (ui-design).

### 3.9 Accessibility
- WCAG 2.5.1 (pointer gestures) and 2.5.7 (dragging movements): every stroke has a single-pointer alternative, the taps of M3.3 (one tap per word, or a tap and the dialog's word buttons), which keep working unchanged (I-B5). "Remove word" is a single tap.
- Keyboard and screen readers: the marks list rows (M3.5) stay the keyboard path to every mark. A screen reader's double tap on a word sends a `click`, so it reaches the dialog with the tapped word and "Remove word", whose name says the word (3.7; VoiceOver and TalkBack: not checked). From the keyboard (a list row) there is no tapped word, so there is no "Remove word": the dialog's "Remove mark" and word buttons stay. Accepted (R10): a keyboard user gets any range in edit mode (select with the keyboard, "Mark text", M3.4) after "Remove mark". "Remove first word" and "Remove last word" would put four word buttons on a sheet that is already near the screen's height (3.7), for a path the phone owner does not use.
- Target sizes: "Remove word" is a full-width 44 px action. A word in the text is lower than 44 px, as on `main`; it is text in a sentence (the inline exception of WCAG 2.5.8), a stroke may start between two lines (3.3), and a space counts as the word before it.
- Motion: nothing new moves (3.3), so there is nothing for `prefers-reduced-motion` to switch off.
- `pinch-zoom` stays allowed on the text (WCAG 1.4.4); `touch-action: pan-y` alone would block it.
- No new tab stops, no new roles. The preview is visual only; nothing is announced, as for taps today. Colour is still never the only signal: the preview has the kind's underline style, as a saved mark does.

### 3.10 Phones: what is already in place
- `user-select: none`, `-webkit-user-select: none` and `-webkit-touch-callout: none` on the text (M3.2) keep a held finger from starting a native selection or the iOS callout; nothing new is needed. `MarkView` also calls `preventDefault()` on `contextmenu` while `brush` is on, so a long press on Android opens no menu (not checked on a device).
- No haptics (section 2).
- The finger hides the word under it; the paint that trails behind the finger is the feedback, as with a marker on paper. No magnifier and no bubble above the finger.
- A new mark adds a row to the list under its post when the finger lifts, so the posts below move down by one row (44 px or more) then, never while the finger is down (the preview adds no row).

## 4. Data, REST, MCP and AI apps: no change
- No migration, no new route, no route change. A stroke is a `POST` or a `PATCH` plus a resolve, and a split is a `POST` plus a `PATCH`, all routes of the marks plan section 5. The server never reads `mark_brush` (only `/api/auth/me` answers it, through `FLAGS`).
- MCP: no tool, description, trigger, server instruction or result text changes (marks plan I7). The admin tool `admin_set_flag` gains `mark_brush` in its `flag` enum, which is built from `FLAGS` (section 5): expected, as for `marks`. A stroke makes an ordinary mark (word-snapped, one of the five kinds, at most 1000 units); a split makes two ordinary marks with the same note; `get_draft` lists them as it lists any mark, as text and as JSON, in English and Hebrew, for every client (marks plan section 6, I9, I11). `tests/api/mcp-marks.test.js` and `tests/api/mcp-discovery.test.js` pass unchanged.
- Client matrix (`docs/architecture/client-matrix.md`): no row or cell changes; no AI app sees anything new. Task issues carry `Clients and languages: none (web app only; no MCP, REST or result change) / EN; matrix rows: none`.
- Capabilities (`docs/architecture/capabilities.md`): no row changes. The brush and "Remove word" are new ways to use "Add or change a mark" and "Clear marks" in the UI, which REST already has, with the MCP cell `no: the user adds marks in the browser; an AI app fixes and clears them` as it is.
- Sealing, locking, view-as, sharing and history: unchanged (marks plan section 7); every write goes through the same routes.

## 5. Feature flag
`server/admin/flags.js` `FLAGS` gets, appended at the end (`tests/api/flag-conformance.test.js` reads `FLAGS[3]` by index):
`{ name: 'mark_brush', chooser: 'admin', values: ['off', 'on'], meaning: 'Mark mode: swipe a finger or the mouse across words to mark them in one stroke, and remove one word from a mark in its dialog. Needs marks on. off keeps mark mode tap only.' }`
- A new flag, not a third value of `marks`: the server reads `marks = 'on'` in SQL in `server/routes/marks.js` and twice in `server/routes/drafts.js` (`has_marks`, `mark_count`), and a value `brush` would need every one of them changed for a change the server does not see. The stack contract (`feature-flags` skill) has named values with the first as the default: `off, on` is that.
- No seed row, so it reads as audience `admin` with `off`: nobody gets it until the admin sets it. It does nothing while `marks` is off.
- The admin page `/admin/flags` gets a "Mark brush" section after "Marks", with Off and On and the audience, laid out like "Marks". `admin_list_flags` and `admin_set_flag` pick it up from `FLAGS`: the `flag` enum of `admin_set_flag`'s input schema is built from `FLAGS` (`server/mcp/admin-tools.js`), so it gains `mark_brush`. That is expected, as it was for `marks`, and is the only MCP change of this plan: an admin tool's schema, not a tool, a description or a result that AI apps see for drafts.
- Rollout (Shaked's step, in the Handoff of Task 3 and again in Task 5): on preview, as the admin, `mark_brush` value `on`, audience `admin` (with `marks` on); try it on the phone (`try-preview`); then audience `all` in production, after `marks`.
- Removal: once both flags are at `all` for 30 days the audit lists it (stack rule); removing it is a later task.

## 6. Invariants (checked at every checkpoint)
From the marks plan, where they apply (their text is in its section 9): **I1** (a mark write never changes the draft or makes a revision), **I3** (no plain quote or note in SQL with sealing on), **I4** (a locked draft has no marks), **I5** (`marks` off: no mark UI), **I6** (owner only), **I7** (no new MCP tool; no tool text change at all in this plan; the one expected difference is the `flag` enum of `admin_set_flag`, built from `FLAGS`, which gains `mark_brush`, section 5), **I8** (`anchorMark` is the only anchoring code; offsets are UTF-16 units of the stored text), **I9** and **I11** (unchanged, because no server text changes), **I10** (ui-design). I2 is not touched (no server change).

New:
- **I-B1** No change under `db/`, `api/`, `server/` other than `server/admin/flags.js` and the `flags` wording of `server/openapi.js`. No MCP result changes: `tests/api/mcp-marks.test.js` passes unchanged. `admin_set_flag`'s `flag` enum gains `mark_brush` by itself, from `FLAGS` (section 5).
- **I-B2** A stroke writes at most one `POST`, or one `PATCH` and at most one resolve call. A "Remove word" writes one `PATCH`, or one `POST` and one `PATCH` (and one resolve only to undo a half-done split).
- **I-B3** A stroke never crosses posts, never cuts a word, never passes 1000 UTF-16 units, never changes or clears a mark of another kind, and never clears a mark that has a note.
- **I-B4** A stroke that is cancelled (`pointercancel`, a second pointer, Escape, the page hidden) writes nothing and leaves no preview. A touch or pen whose first 12 px are not sideways (3.3) paints nothing and writes nothing.
- **I-B5** Taps do exactly what M3.3 says, with the flag on or off; the only `click` ignored is the one right after a stroke.
- **I-B6** `mark_brush` off, or mark features not available: mark mode renders and behaves as on `main` (no pointer handlers, `touch-action: manipulation`, the old hint, no "Remove word", the quote not cut and with no bold word). The one thing that is the same for everyone is the drawing rule for two marks with the same start (3.4, `onTop`): it picks one of the two results `main` could already give, so no test of `main` changes.
- **I-B7** "Remove word" never loses a note or the colour: both parts of a split carry them, and the right part's `POST` goes before the left part's `PATCH`, so a refused `POST` changes nothing.
- **I-B8** With the flag on, a vertical swipe that starts on the text still scrolls the page.
- **I-B9** The lift of a stroke that saves changes nothing on the screen: the preview is the outcome already applied to the marks (`applyOutcome`, 3.3), drawn by the rule saved marks are drawn by (`onTop`, 3.4), so every word keeps the look it had under the finger. The one exception is a new "My note" mark, whose dialog opens (3.4 rule 1).
- **I-B10** The brush is direction-neutral: no brush code reads `dir`, names left or right, or orders words by x position. "Sideways" is an absolute value, and a range's order comes from text offsets only, so a Hebrew stroke (to the left) and an English one (to the right) run the same code.

## 7. Risks and open questions (each with the default taken)
| # | Risk or question | Default |
|---|---|---|
| R1 | `touch-action: pan-y pinch-zoom` behaves as 3.2 says (a sideways start gets every move of the touch; an up or down start scrolls) in iOS Safari and Android Chrome. This is how sideways carousels work. The CSS itself parses on both phones (known): MDN's compat data, `css/properties/touch-action.json` (read by the validator; this session's network refused the host), lists `pan-y` and `pinch-zoom` from Safari 13, Safari on iOS the same, and Chrome for Android the same as desktop Chrome. How a device then treats a touch (the direction lock above) is not checked, here or on a device. | Task 3 tests it in Chromium with real touch input (CDP); Shaked's phone try after Task 3 is the check for iOS. The trigger is fixed: if on either phone a sideways stroke scrolls the page or paints nothing, or an up or down swipe on the text does not scroll (phone checks 1 and 2 of Task 3's Handoff), a follow-up task builds the "Brush" switch; nothing else does. Its design, fixed here so that task needs no second design check: a `sm` toggle button "Brush" (`aria-pressed`) at the inline end of the hint line, the hint in its short form "Swipe or tap: <UI label>" (about 211 px and the button about 64 px of 288 px at 320 px; estimates, measured then); on, the text has `touch-action: pinch-zoom` and every one-finger move on it paints, with no sideways rule; off, the text is as on `main` (taps, and scrolling anywhere); the choice is remembered on the device like the colour. The tap path keeps working meanwhile, and Task 4 does not wait for it. |
| R2 | The system Back swipe from a screen edge takes a stroke. | Text is at least 32 px from both edges on phones (Task 3 measures it); a Hebrew line starts at the right edge, an English one at the left. A stroke drawn towards the edge is never a Back swipe (3.2). Not checked on a device: phone check 5 of Task 3's Handoff. |
| R3 | A diagonal thumb stroke is taken for a scroll. | Then `pointercancel`, nothing is written, and the page scrolls a little. A stroke that starts between 27 and 45 degrees from the line does nothing at all (the sideways rule of 3.3). Either way he strokes again, flatter; the hint says "swipe" and taps always work. |
| R4 | A scroll that starts sideways by accident makes a mark. | The likely accident is a thumb scroll that starts diagonally: the browser gives it to the page, and it would paint every line the thumb passes. The sideways rule of 3.3 drops it (twice as far sideways as up or down in the first 12 px). What still gets through makes a mark that is one tap and "Remove mark" away, or, when it joined a mark that has a note, one "Remove word" for each wrong word (the worst case; there is no undo). Phone check 3 of Task 3's Handoff: if scrolling still paints, `SIDEWAYS` goes from 2 to 3 (a deviation line); if that is not enough, the "Brush" switch of R1. |
| R5 | Joining loses a note. | Never: a mark with a note is never absorbed (I-B3); the keeper is the first mark with a note. |
| R6 | A split at 100 marks. | "Remove word" disabled for a middle word, "At the limit of 100 marks"; a trim still works. |
| R7 | A split half done (the `POST` worked, the `PATCH` failed). | The new right mark is cleared at once; if that also fails, the list is read again and both show; the owner removes one. |
| R8 | Redraws during a stroke. | One redraw of one post per word change (the hit-test runs once a frame), not per `pointermove`. |
| R9 | Mixed Hebrew and English: a sideways stroke covers a logical range that holds words the screen shows elsewhere. | Accepted: native selection does the same, and the preview shows what will be saved. |
| R10 | From the keyboard there is no "Remove word" (a list row has no tapped word). | Accepted (design review): "Remove mark" and the word buttons remain, and any range can be made from the keyboard in edit mode (3.9). No "Remove first word" or "Remove last word". |
| R11 | Playwright cannot show iOS behaviour (no WebKit project in `playwright.config.ts`). | Chromium with CDP `Input.dispatchTouchEvent` for touch; whether that input goes through touch-action and scrolling as a finger does is not checked: if the vertical-swipe case does not scroll, the test says so and the check is Shaked's. |
| R12 | A stroke that starts on a marked word paints instead of opening the dialog. | Accepted: a tap opens it (3.6); a stroke is a deliberate move. |
| R13 | Overlapping marks of different colours after strokes. | The drawing rule of M3.2 handles overlap, with the tie rule of 3.4 so the result is the same after every reload, and the preview follows the same rule, so no paint changes at the lift (I-B9). The list shows both. AI apps get both, each with its meaning. |
| R14 | The click a browser sends after a stroke makes a tap mark too. | It is swallowed (3.3); the next `pointerdown` resets it, so a real tap is never lost. |
| R15 | The extra `touchmove` listener slows scrolling. | It is on the mark view only, only with the flag on, and returns at once unless a stroke runs. |
| R16 | The tie rule of 3.4 (`onTop`) also runs with the flag off. | Accepted: it only decides between two marks with the same start, which `main` draws in the order of their ids. The tests of `main` pass unchanged (I-B6). |
| R17 | A tap that slips 12 px sideways is read as a stroke. | On an unmarked word the result is the tap's (one word marked). On a marked word nothing opens; he taps again. 12 px is about the slop a browser allows a tap (not checked for each browser). |
| R18 | A stroke in "My note" opens the dialog at the lift, but the phone keyboard does not open (iOS shows it only for a focus inside a user gesture; a `pointerup` should count, not checked). | One tap on the note field opens it. Phone check 6 of Task 3's Handoff. |
| R19 | "Remove word" is pressed in place of "Cancel", or the other way round (both are bordered buttons). | "Word removed" says what happened, and one tap on the word puts it back. It no longer looks like "Remove mark", the mix-up that would cost a note (3.7). |
| R20 | The sticky header and the bottom bar leave about 330 px of text at 390 x 664 (about 9 lines; read off the Task 5 picture), and a stroke does not scroll. | A longer passage is two strokes that join (section 2). Auto-scroll is a later task if Shaked asks. |

## 8. Tasks (one PR each)
Each PR adds `docs/changelogs/<UTC YYYYMMDD-HHMMSS>-<slug>.md` (a picture line when it is visible, `docs/operations/changelog.md`), updates `docs/features/draft-marks.md`, runs `npm run docs:refresh` and `npm run precommit:checks`, and ticks its box in section 12.

| Task | Needs | After it |
|---|---|---|
| 1 flag `mark_brush` | none | the admin can turn it on; nothing else visible |
| 2 stroke rules and writes | none | nothing visible (pure rules, the tie rule of 3.4 and `useMarks.merge`, unit-tested) |
| 3 the brush in mark mode | 1, 2 | **Shaked can mark with a finger** (try-preview handoff) |
| 4 Remove word | 3 | one word comes out of a mark |
| 5 finish | all | rollout handoff |

Tasks 1 and 2 can run side by side: they share no source file. Task 4 follows Task 3 because both change `MarkView.jsx`; it does not wait for Shaked's phone try of Task 3 (a tap and the dialog do not depend on the stroke), and a "Brush" switch task (R1), if a phone check asks for one, runs beside it. Two tasks side by side both edit section 12, the Deviations list and the feature doc: update the branch by merging `main` and keep both sides' lines.

### Task 1: the `mark_brush` flag (nothing visible but the admin section)
- Files:
  - `server/admin/flags.js` (append the flag of section 5);
  - `src/pages/admin/AdminFlagsPage.jsx` (the "Mark brush" section after "Marks", with the copy of 3.8; its options are laid out like "Marks", so `FlagControls`' orientation check names `mark_brush` beside `marks`);
  - `server/openapi.js` (the `flags` description names `mark_brush`), `docs/agents/api.md`, `docs/operations/admin.md` (the `admin_set_flag` row lists `mark_brush`) and `docs/features/platform-and-auth.md` (the flag lists);
  - `docs/features/draft-marks.md` (one line: the flag exists, off).
- Acceptance: `/api/auth/me` answers `flags.mark_brush` `off` to everyone, the admin too until set; the admin can set value and audience on `/admin/flags`; `admin_list_flags` lists it.
- Tests: `tests/api/auth.test.js` and `tests/api/flag-audience.test.js` (the flags answer has the seventh key), `tests/api/admin-flags.test.js` (default, audiences), `tests/unit/AdminFlagsPage.test.jsx` (the section sets value and audience), `tests/api/flag-conformance.test.js` passes unchanged.
- Handoff: none (nothing for Shaked yet).

### Task 2: stroke rules and writes (nothing visible)
- Files:
  - `src/utils/markStroke.js` (new): `strokeRange(text, first, current)` (the range of 3.3, or `null` past 1000), `strokeOutcome` (3.4), `applyOutcome(marks, outcome, kind)` (the preview, 3.3) and `onTop(a, b)` (3.4, "Drawing"). `withoutWord` and `quoteAround` come in Task 4.
  - `src/components/MarkedText.jsx` (`markAt`) and `src/utils/markTap.js` (`shownAt`) use `onTop` in place of their own copies of the rule. Their tests pass unchanged; one that does not is a deviation line.
  - `src/utils/useMarks.js`: `merge(id, range, absorb)` (3.5: the `absorb` set on the keeper's queue, sent and cleared by `sendRange` and `update`, the absorbed queues stopped, the `PATCH` and the resolve as one job), with a quiet clear (resolve, no toast, and the mark dropped from the list and from `confirmed`) that Task 4 reuses; `MarksProvider` passes it on (`src/utils/marksContext.js`, and `merge` added to the `NONE` value).
- Acceptance: every rule of 3.4, the drawing rule included, and every write of 3.5, through the hook; I-B2 and I-B3 for strokes.
- Tests:
  - `tests/unit/markStroke.test.js` (new): `strokeRange` forwards, backwards (the finger ends on an earlier word of the text than it started on; in Hebrew that is a stroke to the right), on one word (first and current are the same word), across a line break and an empty line, over an emoji (offsets after it), in a Hebrew text and an English one with the same word offsets (the same answer, I-B10), and `null` past 1000; `strokeOutcome` rules 1 to 4: a one-word range on an unmarked word (create) and on a word of a mark of the chosen kind (none), no mark near, a mark of the kind before, after, under and on both sides, two marks bridged (absorb), a keeper chosen by its note, a noted mark left alone, another kind left alone, the 1000 limit, a stroke inside a mark (none), `note` merges with no dialog.
  - `onTop`, in `tests/unit/markStroke.test.js`, `tests/unit/MarkedText.test.jsx` and `tests/unit/markTap.test.js`: the later start wins; on the same start the shorter mark is drawn and opened; on the same range the later `created_at`; a mark with no `created_at` is the newest; then the later in the list (the case `main` tests).
  - `tests/unit/useMarks.test.js`: `merge` shows at once and hides the absorbed marks; one `PATCH` after 400 ms, then one resolve with every absorbed id; two merges inside the 400 ms send one `PATCH` and one resolve with the ids of both; a dialog `update` of the keeper sends the waiting set too and clears it; an absorbed mark whose `POST` is in flight is resolved by its server id after it answers; an absorbed mark whose `POST` failed is left out of the resolve; an absorbed mark's waiting grow sends no `PATCH`; a poll that answers between the `PATCH` and the resolve does not bring the absorbed marks back (`busy()` stays true for the one job); a failed `PATCH` or resolve reads the list again (the absorbed marks come back) and shows the toast; the poll does not run while the merge waits.
- Handoff: none.

### Task 3: the brush in mark mode (needs Tasks 1 and 2; the first task Shaked can use)
- Files:
  - `src/utils/useMarkMode.js` (`brush`, 3.1);
  - `src/utils/useBrush.js` (new: pointer handling, the begin rule with `START_PX = 12` and `SIDEWAYS = 2`, the per-frame hit-test, pointer capture, cancel, the `touchmove` guard and the swallowed click of 3.2 and 3.3; it answers the preview range and calls back on the lift);
  - `src/components/MarkView.jsx` (`ModeBody` passes `mode.brush`; `MarkView` uses `useBrush` when `brush` is on, draws the post being stroked with `applyOutcome(marks, strokeOutcome(...), kind)` while the finger is down, and at the lift applies the same outcome with `create`, `merge` or `openNew`; `contextmenu` prevented, 3.10);
  - `src/components/MarkedText.jsx` and `.css` (no new prop: the preview comes in `marks`, from `applyOutcome`, drawn by `onTop` with no transition; the class `marked-text--brush` with `touch-action: pan-y pinch-zoom`);
  - `src/components/MarkToolbar.jsx` (the hint of 3.8 when `brush` is on).
- Keep `DraftEditorBody` and `MarkView` under the lint complexity limit (20): the pointer logic lives in `useBrush`, the rules in `markStroke.js`.
- Acceptance:
  - with `brush` on: a sideways stroke across words previews and saves one mark per 3.4, in a Hebrew post (to the left, and back to the right) and in an English one; a short stroke on one word marks it; a vertical swipe on the text scrolls and saves nothing; a touch that starts diagonally paints nothing; a tap does what M3.3 says; a stroke stays in its post; a second pointer or a cancel saves nothing;
  - the lift changes no word's look (I-B9): a stroke over a later-starting mark of another colour leaves that mark's words in their colour during the stroke and after it;
  - with `brush` off: I-B6 (the same DOM classes, no listeners);
  - the hint "Swipe or tap words: Rephrase like me" fits one line at 320 px (if it does not, the short form of 3.8, with a deviation line); no sideways scroll at 390, 375 and 320 px; the text is at least 32 px from each screen edge at 390 px.
- Tests:
  - `tests/unit/useBrush.test.js` (new, synthetic `PointerEvent`s; jsdom 29 has `PointerEvent` but no `setPointerCapture`, `releasePointerCapture` or `document.elementFromPoint`, so the test stubs all three): does not begin within 12 px; begins at 12 px sideways for a touch (to the left and to the right alike), and for a mouse in any direction; a touch that is 12 px away and less than twice as far sideways as up or down is dropped until it lifts, whatever it does next; a stroke on one word answers that word; a down between two lines takes the first word the pointer reaches; the range follows the finger, shrinks back and turns round past the first word; ignores another post and a point under the header; stops at 1000; cancel paths of I-B4, the swallowed click and its reset, the `touchmove` guard calls `preventDefault` only during a stroke, a mouse button other than the main one does nothing; a tap's `click` has the word span as its target (no capture was set) and `setPointerCapture` is called once, at the `pointermove` where the stroke begins, never at `pointerdown`; a re-render that replaces the touched span (it becomes part of a `<mark>`, so the old node leaves the document) still has the guard call `preventDefault` on a `touchmove` sent to the detached node, through the listener added to the `touchstart` target, which is removed at `touchend` and `touchcancel`.
  - `tests/unit/markStroke.test.js`: `applyOutcome` for `create` (adds the `preview` mark with no `created_at`), `merge` (the keeper's joined range, the absorbed marks left out) and `none` (unchanged).
  - `tests/unit/MarkedText.test.jsx` and `tests/unit/MarkView.brush.test.jsx` (new): the markup during a stroke (the marks of `applyOutcome`) equals the markup after the lift (the marks as `create` or `merge` leave them), ignoring `data-mark`, for a stroke over a mark that starts earlier, one that starts later, a join with a mark of its own kind, and Codex's case of 3.3 ("one two" of the chosen colour, "two three" of another, a stroke on "three four"); `MarkedText` has no `preview` prop; the brush class only with `brush`; `tests/unit/MarkToolbar.test.jsx` (both hints), `tests/unit/useMarkMode.test.js` (`brush` needs both flags and `marksAvailable`), `tests/unit/DraftEditor.markMode.test.jsx` (flag off: the `main` DOM).
  - `tests/e2e/draft-marks.spec.ts` (turn `mark_brush` on in `beforeAll` and off in `afterAll`, like `marks`), at 390 x 664 on the Hebrew draft. The `chromium` project is Desktop Chrome with no `hasTouch` (`playwright.config.ts`), so the touch cases run with `hasTouch: true` (`test.use({ hasTouch: true })`, or a context made with it, as the spec's own helper does for the Task 5 taps):
    - a sideways touch stroke over three words of a Hebrew post, from its first word to the left (CDP `Input.dispatchTouchEvent` on the Chromium project): the API has one mark with that quote; `window.scrollY` did not change;
    - the same three words stroked the other way (from the third word to the right), after clearing: the same quote;
    - a stroke to the right over three words of an English post of the draft (add one to the test draft if it has none): one mark with that quote;
    - a touch stroke of 20 px inside one long word: the API has a one-word mark;
    - a vertical touch swipe that starts on a word: `window.scrollY` changed and the API has no new mark (if CDP touch does not scroll at all, mark this case `test.fixme` with the reason and say so in the PR: R11);
    - a second stroke next to the first: still one mark, longer (the API);
    - a stroke that bridges two marks of the chosen kind: one mark, the other cleared (the API);
    - a mouse drag (`page.mouse`) at 1280 x 800: one mark;
    - a mouse drag in "My note": the mark dialog opens with the stroke's quote and stays open (the click after the drag does not reach the scrim), and Cancel leaves no mark and no paint;
    - a tap still makes a one-word mark;
    - one RTL screenshot during a stroke (the preview), light and dark.
- Handoff: rollout steps of section 5 and the `try-preview` label, with the phone checks, numbered so his answer can be short, on his iPhone and his Android phone:
  1. a sideways stroke along a Hebrew line paints the words and the page does not scroll, also when the finger goes on to the next line;
  2. an up or down swipe that starts on the text scrolls;
  3. scrolling the thread with the thumb, as he does when he reads, paints nothing;
  4. a long press shows no callout and no menu;
  5. a stroke that starts on the first word of a line (the right edge in Hebrew) does not go Back or Forward;
  6. a stroke in "My note" opens the dialog with the keyboard up.
  A "no" to 1 or 2 starts the "Brush" switch task of R1; a "no" to 3 changes `SIDEWAYS` (R4); a "no" to 4, 5 or 6 is a follow-up of its own (R2, R18).

### Task 4: Remove word (needs Task 3)
- Files:
  - `src/utils/markStroke.js` (`withoutWord` and `quoteAround`, 3.7);
  - `src/ui/Dialog.jsx` (an action's optional `ariaLabel`, passed to `Button`) and its row in `docs/architecture/ui-components.md`;
  - `src/components/MarkView.jsx` (`openMark(id, { word })` when `brush` is on) and `src/utils/marksContext.js` (the dialog state keeps the word and the mark's range at the tap);
  - `src/components/MarkDialog.jsx` and `.css` (the bold word in the quote and the cut before it, the secondary "Remove word" action with its name and its rules, the trim and split writes of 3.7 in `MarkDialogHost`);
  - `src/utils/useMarks.js` (`createNow` gets an option to keep the server's `stale_text` words, 3.7).
- Acceptance: every rule of 3.7; I-B7; the toast "Word removed"; no "Remove word" from a list row, for a one-word mark, for a moved mark, or with `brush` off; with a two-line quote at 390 x 664 the four actions are on screen and the sheet does not scroll.
- Tests:
  - `tests/unit/markStroke.test.js`: `withoutWord` for the first, last and a middle word, a one-word mark (`all`), punctuation next to the word, a mark that starts or ends inside a word, Hebrew and an emoji; `quoteAround` for a word near the start (no cut), a word far into a long quote (the cut is at a word start at most 24 units before it), Hebrew, and no tapped word.
  - `tests/unit/Dialog.test.jsx`: an action's `ariaLabel` is the button's name.
  - `tests/unit/MarkDialog.test.jsx`: when the action shows and when it does not; the order of the actions; it is a secondary button named "Remove word: <the word>"; the bold word, also in a quote longer than two lines (after "… "); disabled with "Write a note first" for "My note" and an empty note; trim sends one `PATCH`; split sends the `POST` then the `PATCH`, with the kind and the note on both; a refused `POST` sends no `PATCH`; a failed `PATCH` clears the new mark and it is not on the screen afterwards, also when the reload answers before the resolve; "At the limit of 100 marks" for a middle word at 100 marks counted with every status (stale and gone marks included), and not for an end word.
  - `tests/e2e/draft-marks.spec.ts`: mark four words with a stroke, tap the third, "Remove word": the API has two marks with the same kind and note and the right quotes; tap the last word of the left one, "Remove word": one word shorter; the bottom sheet's four actions are all on screen at 390 x 664 with a two-line quote and the panel does not scroll (bounding boxes, `scrollHeight <= clientHeight`), light and dark screenshots of the dialog on a long Hebrew mark (the bold word shows).
- Handoff: the `try-preview` label, and the phone check: tap a marked word, "Remove word", on his phone.

### Task 5: finish
- Files: `docs/features/draft-marks.md` (the brush and "Remove word", final), `README.md` (features line), this plan (Status done, section 12 ticked).
- Acceptance: the feature doc says what is built and what is not checked (R1, R2, R11, the phone checks Shaked reported or not); `tests/api/mcp-marks.test.js` and `tests/api/mcp-discovery.test.js` unchanged and passing (I-B1).
- Tests: the full unit and API suite, and `tests/e2e/draft-marks.spec.ts`.
- Handoff: the rollout of section 5, and whatever phone checks are still open.

## 9. What the executor must not change
- The marks plan's texts, tokens, limits and routes. A change there is a deviation that waits for the validator (section 11, checkpoint 3).
- The tap rules (M3.3) and their tests: they stay green unchanged (I-B5).

## 10. Owner-facing choices
The flag's name, its values and the admin section are new. No existing owner-facing choice is renamed or reworded (AGENTS.md, "Never").

## 11. Plan checkpoints (the executor does this after every task, before it opens the PR)
1. Re-read this whole file, not from memory, and the sections of `docs/plans/draft-marks.md` it points to.
2. Tick the task in section 12 and write the PR number.
3. Compare the PR's file list with the task's Files. Any file added or missing, and any change to an endpoint, a text, a token value or a limit, goes as one line in "Deviations" below, with the reason. A deviation that changes section 3, 4, 5 or 6 waits for the validator (opus) before the PR is pushed.
4. Check invariants I1, I3 to I11 (as listed in section 6) and I-B1 to I-B10 one by one. For each, say in the PR body how it was checked: the test name, or "not affected".
5. Check that the next task's assumptions still hold (names, files, the hook's answers). If not, fix that task's text in this file in the same PR.
6. Confirm that the client matrix and the capabilities table are unchanged (section 4), and that no MCP test file changed.
7. Write in the PR body: "Checkpoint: plan re-read, Task <n> ticked, <k> deviations, invariants checked."

Deviations:
- Task 2: `remove` of a keeper with a waiting merge resolves the keeper and its absorbed marks in one call (I-B2 holds); without it the absorbed marks stay hidden and unresolved and come back at the next poll.
- Codex review of PR #1010: the absorbed set is taken when the keeper's job runs, not when it is queued, and a dead queue's skipped job releases what is left. A keeper whose POST was still out (and then failed, or was itself absorbed) no longer leaves dead or unresolved absorbed marks. The job sends the newest waiting range with the set.
- Codex finding on PR #1008: no pointer capture at `pointerdown`. Under Pointer Events 3 a tap's `click` goes to the capture target, so `MarkView`'s `event.target.closest('[data-start]')` would find no word and taps would stop working. `setPointerCapture` on the root is called once, synchronously, in the `pointermove` where the stroke begins (12 px, and twice as far sideways for a touch or pen), before the first preview render; the `click` after a stroke lands on the root and is swallowed (3.3). Task 3 tests that a tap's `click` target is the word span and that the capture is set only at the stroke's begin.
- Validator review of PR #1008: the `touchmove` guard also listens on the `touchstart` target. Touch Events keep their first target for the whole touch, and the first preview render replaces the touched span (`MarkedText` keys a run of spans and a `<mark>` by the same offset), so a listener on the root alone stops seeing the touch after one frame. The root listener stays; `useBrush` adds a `{ passive: false }` `touchmove` listener to `event.target` on `touchstart` and removes it on `touchend` and `touchcancel` (3.2). Task 3 unit-tests a re-render that detaches the span.
- Validator review of PR #1008: `merge` is written out (3.5). Absorbed ids collect in a set on the keeper's queue, which every `merge` adds to and which `sendRange` and `update` send and clear; each absorbed mark's queue stops (timer cancelled, `dead`, its chain waited for so an in-flight `POST` gives a server id, a mark whose `POST` failed left out); the keeper's `PATCH` and the resolve are one queue job, so `busy()` stays true between them and a poll cannot bring the absorbed marks back. Task 2's tests cover each case.
- Validator review of PR #1008: the 100-mark check of a split counts `store.marks.length`, every status, as the route counts every row of the draft (3.7); the quiet clear that undoes a half-done split also drops the right part from the list and from `confirmed`, as `createNow` does for a cancelled note, because the rollback's reload could otherwise answer first and show it again (3.7, Task 2 Files).
- Validator review of PR #1008: `admin_set_flag`'s `flag` enum is built from `FLAGS` (`server/mcp/admin-tools.js`), so it gains `mark_brush`. Expected, as for `marks`, and now said in sections 4, 5 and 6 (I7, I-B1).
- Validator review of PR #1008: R1 now says what is known. MDN's compat data (`css/properties/touch-action.json`, read by the validator) lists `pan-y` and `pinch-zoom` from Safari 13, Safari on iOS the same, and Chrome for Android as desktop, so the CSS parses on both phones; how a device treats the touch stays not checked.
- Validator review of PR #1008: test setup facts. jsdom 29 has `PointerEvent` but no `setPointerCapture`, `releasePointerCapture` or `document.elementFromPoint`, so `tests/unit/useBrush.test.js` stubs all three; the `chromium` Playwright project is Desktop Chrome with no `hasTouch`, so the touch cases of the e2e spec run with `hasTouch: true` (Task 3).
- Codex finding on PR #1008: the preview could differ from what is saved. With "one two" marked in the chosen colour, "two three" in another, and a stroke on "three four", a raw-range preview showed "three" in the chosen colour, and after the lift the joined mark started at "one", so "two three" (which starts later) showed its own colour there. The preview is now the outcome applied: pure `applyOutcome(marks, outcome, kind)` in `src/utils/markStroke.js` (`create` adds a `preview` mark with no `created_at`, `merge` gives the keeper the joined range and hides the absorbed marks, `none` changes nothing), passed to `MarkedText` as its `marks`; the `preview` prop is dropped (3.3, I-B9, Tasks 2 and 3). 3.4's line on words of another colour compared that mark with the stroke's range; it is the joined range that decides (the range the outcome saves), and the line now says so. Task 3 tests that the markup during a stroke equals the markup after the lift, ignoring `data-mark`, with this case among them.

### Design review (fable)
Done on 2026-12-19, before Task 1, by the design role. Nothing was run in a browser for it: the widths and heights it gives are read off the pictures in `docs/changelogs/img/` and the tokens, and each says which task measures it. The planner asked for a ruling on:
1. Drag against scroll (3.2): the direction rule with `touch-action: pan-y pinch-zoom` and no switch, against a "Brush" switch or a long press. Is the fallback of R1 the right one?
2. The range while the finger is down (3.3): from the first word to the word under the finger (it shrinks when the finger goes back), against every word passed (it never shrinks).
3. Strokes over marks of another colour (3.4): leave them (overlap), against repaint (split or clear them).
4. "Remove word" (3.7): a dialog action that saves at once, against a pending change in the body row with the word buttons that goes with Save; the sheet height at 390 x 664 with four actions.
5. The hint "Tap or swipe words: <UI label>": the verb, and whether it fits one line at 320 px.
6. The preview's look during a stroke: the kind's own look (as specified), or a lighter "not saved yet" look (a new token).
7. The keyboard path for removing a word (R10): accept, or add "Remove first word" and "Remove last word" to the dialog for a mark opened from a list row.
8. Focus when a tap opens a mark with no note: Save (as today), or the note, since the owner's "add text on top" comes from that tap.
9. A stroke in the Note colour that makes a new mark opens the dialog on lift (3.4 rule 1): confirm.

The rulings, one line for each question:
- Design review (fable): question 1, the direction rule stays and the first version has no switch and no long press: it is what he asked for (choose the colour, move the finger), a switch is a mode inside a mode with no room at 320 px, and taps always work. The fallback of R1 is the right one; its trigger (phone checks 1 and 2) and its design (a "Brush" toggle at the end of the hint line) are now fixed in R1.
- Design review (fable): question 2, the range is from the first word to the word under the finger and shrinks back: a mark is one range, and with no undo the way to fix an overshoot is to slide back before lifting, as a native selection does. It may also turn round past the first word.
- Design review (fable): question 3, marks of another colour are left (overlap), never repainted: repaint would split or clear marks and their notes on a stroke meant to add, with several writes for one stroke. What changed is how it looks: see the preview and tie lines below.
- Design review (fable): question 4, "Remove word" is a dialog action that acts at once: a pending change would cost a third tap and has no quote to show for a split. It is a secondary button, not `danger-quiet`, so it cannot be taken for "Remove mark" under a thumb. Four actions and a two-line quote are about 616 px of 664 (an estimate; Task 4 measures it).
- Design review (fable): question 5, the hint is "Swipe or tap words: <UI label>": the new and faster way first, "swipe" because "drag" moves a thing. The longest is about 253 px of 288 px at 320 px (an estimate; Task 3 measures it), and the short form "Swipe or tap: <UI label>" is decided for the case that it wraps.
- Design review (fable): question 6, the preview has the kind's own look and no new token: a marker has no "not saved yet" ink, a lighter tint is hard to see under a finger in daylight, and a new colour would need new contrast pairs. Nothing changes at the lift, and that is the sign it is saved.
- Design review (fable): question 7, accepted, no "Remove first word" or "Remove last word": the keyboard gets any range in edit mode ("Remove mark", then select and "Mark text"), and four word buttons would not fit a sheet that is already near the screen's height.
- Design review (fable): question 8, the focus stays on Save, also for a mark with no note: the same tap now leads to "Remove word" and "Remove mark" at the bottom of the sheet, which a keyboard that opened by itself would cover. The note is the first field, one tap away.
- Design review (fable): question 9, confirmed: a new "My note" mark from a stroke opens the dialog at the lift with the note focused, because the routes refuse a note mark with no note; a stroke that joins a note mark opens nothing. Whether the phone keyboard opens at a lift is phone check 6 (R18).

What else changed:
- Design review (fable): a stroke begins after 12 px of travel, not at a second word, so a short stroke on one word marks it. Under the old rule the first thing a person tries, brushing one long word, did nothing and the brush looked broken.
- Design review (fable): a touch or pen paints only when its first 12 px are at least twice as far sideways as up or down (3.2, 3.3). A browser gives the page every touch that starts more sideways than not, so a diagonal thumb scroll would have painted every line it passed; now it does nothing. A mouse has no such rule.
- Design review (fable): the brush is direction-neutral and says so (I-B10): absolute sideways distance, order from text offsets, no `dir`, no left or right. The tests stroke Hebrew to the left and back to the right, and English to the right. The unit-test line that called a Hebrew stroke "backwards in offsets" was wrong and is reworded.
- Design review (fable): the preview is drawn by the rule saved marks are drawn by, as the newest mark, not on top of everything (3.3, I-B9). Before, a stroke that started ahead of another colour's mark was painted over it and lost that paint at the lift, which reads as a failed save.
- Design review (fable): two marks with the same start had no drawing order a person can see (the list's ties follow the marks' ids). Now the shorter one shows, and on the same range the newer one, in one comparator `onTop` that `MarkedText` and `tapOutcome` share (3.4, Task 2, R16). It also runs with the flag off, where it picks one of the two results `main` could already give (I-B6).
- Design review (fable): a finger that lands between two lines still starts a stroke: the first word is the first one it reaches (3.3). Lines are 36 px apart and a word's tap area is lower.
- Design review (fable): the dialog's quote is cut to two lines, so on a long mark, which strokes make, the bold word could be past the cut. The quote now starts at most 24 characters before the tapped word, after "… " (`quoteAround`, 3.7).
- Design review (fable): "Remove word" has the accessible name "Remove word: <the word>" through a new optional `ariaLabel` of a `Dialog` action (Task 4 adds `src/ui/Dialog.jsx` and its reference row), because a screen reader may not say bold. It is disabled with "Write a note first" where Save is.
- Design review (fable): how a first-time user finds the swipe is the hint line and nothing else: no coach mark, tour, tooltip or banner (section 2, 3.8).
- Design review (fable): feedback at the lift is that nothing changes: no toast, no sound, no haptics; a failed write takes the paint away and shows the danger toast (3.3). A new mark's list row appears at the lift, never while the finger is down (3.10).
- Design review (fable): no undo in the first version, with the reasons written down (section 2): the sideways rule makes an accident rare, every result is one or two taps from fixed, and an Undo has no place on the screen (the toolbar is full, a toast per stroke would cover the text, `Toast` has no action).
- Design review (fable): the "Brush" switch is not in the first version (section 2). Its design is in R1, so a failed phone check starts a build, not another design round.
- Design review (fable): what a stroke over already-marked words looks like is spelled out case by case (3.4): same colour inside does nothing, same colour partly grows or joins, another colour keeps its words, the same range shows the newer colour.
- Design review (fable): the phone checks of Task 3's Handoff are six numbered yes-or-no lines, each tied to what a "no" starts (R1, R2, R4, R18). Task 4 does not wait for them.
- Design review (fable): accessibility lines added (3.9): target sizes, and that the brush adds no motion, so reduced motion needs nothing new.
- Design review (fable): risks R16 to R20 are new (the tie rule with the flag off, a tap that slips, the keyboard at a lift, "Remove word" beside "Cancel", 330 px of text on a phone), and the defaults of R1, R2, R3, R4, R10 and R13 changed with the rulings above. Invariants I-B9 and I-B10 are new, and I-B4 and I-B6 say more.

## 12. Status
- [x] Task 0: this plan (docs only), PR #1008
- [x] Task 1: the `mark_brush` flag (PR #1009)
- [x] Task 2: stroke rules and writes (PR #1010)
- [ ] Task 3: the brush in mark mode
- [ ] Task 4: Remove word
- [ ] Task 5: finish
