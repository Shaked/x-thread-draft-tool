# Plan: a finger brush for mark mode, and removing one word from a mark

Owner: Shaked. Planner: Opus, 2026-12-19. Status: planned (Task 0). Builds on `docs/plans/draft-marks.md` (Tasks 0 to 9 merged, `main` at bb5bc79); "the marks plan" below means that file, and "M3.3" means its section 3.3.
Roles (`.claude/rules/stack-models.md`): planner Opus; design check fable (pending, before Task 1; its changes go under "Design review (fable)" in section 11); executor Sonnet, effort high, one task per PR; validator Opus.
Each PR body says `Implements docs/plans/draft-marks-brush.md Task <n>`, which the net-lines rule needs.

## 1. Goal

His words (2026-12-19, lightly cleaned):
- "Currently I can only pick one word at a time. I also want to use a marker: I choose the colour, then I move my finger on the screen and it marks constantly until I lift the finger. If I continue, I can mark more parts. So it's not all or nothing or just one word, like a brush, but with a finger."
- "If I want to add text on top of that, clicking on something already marked should allow me to do that."
- "If I want to remove something I marked because it's irrelevant, when I click on it I can remove that word."

Done means:
1. In mark mode, with a colour chosen, he puts a finger on a word and slides it sideways across the text: every word from the first one to the one under the finger takes the colour while the finger moves, and lifting the finger saves it as one mark. Another stroke marks more. A stroke next to or over a mark of the same colour joins it.
2. A vertical swipe still scrolls the page, as today, also when it starts on the text.
3. A tap still does exactly what M3.3 says. A tap on a marked word opens the mark dialog, where he writes a note ("add text on top"): built in the marks plan Task 5, kept as it is.
4. In that dialog, opened by a tap on a word, "Remove word" takes that one word out of the mark: from either end the mark gets shorter; from the middle it becomes two marks with the same colour and note.
5. AI apps see marks exactly as today: a stroke makes an ordinary mark, a split makes two. No REST, MCP or database change.
6. Everything is behind a new flag, `mark_brush` (section 5). With it off, mark mode is what `main` has now.

## 2. Non-goals
- No eraser tool or erase brush (no room for a sixth control in the toolbar at 320 px, section 3.8; "Remove word" covers the owner's ask). A later task if Shaked asks.
- No repainting: a stroke never changes or clears a mark of another colour (3.4).
- No auto-scroll at the screen edge while a stroke runs. A stroke never leaves its post, and a post that does not fit on the screen is marked in two strokes that join (3.4, rule 2).
- No brush in edit mode: edit mode keeps native selection and "Mark text" (M3.4).
- No long press, no double tap, no two-finger gestures of our own (3.2).
- No haptics: iOS Safari has no Vibration API (not checked on a device), so it would work on one of Shaked's phones only.
- No change to the REST routes, the MCP tools and their texts, the database, the client matrix or the capabilities table (section 4).
- No undo. Re-marking is one stroke and a wrong mark is one tap and "Remove mark" away, as in the marks plan (R11 there).

## 3. UX spec

### 3.1 Where it shows
- The brush and "Remove word" exist only when both hold: mark features are available (`marksAvailable` of `src/utils/useMarkMode.js`, M3.1) and `user.flags.mark_brush === 'on'`. `useMarkMode` answers this as `brush` (a boolean); `ModeBody` passes `mode.brush` to `MarkView`.
- Otherwise mark mode is the `main` one: `touch-action: manipulation` on the text, no pointer handlers, no `touchmove` listener, the hint "Tap words: <UI label>", no "Remove word" (I-B6).

### 3.2 Telling a stroke from a scroll (the decision)
The text of each post (`.marked-text`) gets the class `marked-text--brush`, which sets `touch-action: pan-y pinch-zoom` in place of `manipulation`. Nothing else on the page changes.
- **What it does:** the browser may still pan vertically and pinch-zoom for a touch that starts on the text, but never pans horizontally and has no double-tap zoom (so taps keep no delay, as `manipulation` gave). A finger that first moves sideways belongs to the page: the browser does not scroll for it and sends every `pointermove` until the finger lifts, in any direction, including down to the next line. A finger that first moves up or down scrolls as today, and the browser sends `pointercancel` to the page, which drops the stroke (I-B4).
- **Why this and not a toggle or a long press:**
  - Lines of text run sideways, in Hebrew and in English, so a stroke along a line starts sideways; scrolling starts up or down. The direction of the first few pixels already says which one the finger means, so no extra step is needed. This is what he asked for: choose the colour, then move the finger.
  - A "Brush" toggle with `touch-action: none` (or `pinch-zoom`) would stop one-finger scrolling on the text, which covers most of a phone screen; scrolling would need the 16 px gutters or a two-finger pan we would have to build (no momentum). One more control does not fit the toolbar at 320 px (3.8).
  - A long press (about 300 ms before the stroke starts) is slow for a "marker", is hard to discover, and on iOS a held finger is where the callout and the haptic menu live.
  - The default can be wrong on a real phone (R1). The fallback is ready: a follow-up adds the toggle (section 7, R1), and the tap path still works whatever happens.
- **Guard while a stroke runs:** `MarkView` adds one `touchmove` listener on its root with `{ passive: false }` (React's own touch listeners are passive), only while `brush` is on. It calls `preventDefault()` only while a stroke has started (3.3), so a browser that does not lock the direction cannot start a scroll in the middle of a stroke. It does nothing to other touches, so scrolling is not held back.
- **Two fingers:** a second pointer that goes down during a stroke cancels the stroke (nothing saved, the preview goes) and leaves the pinch to the browser.
- **Screen edges:** iOS Safari and Android use a sideways swipe from the screen edge for Back. The text sits at least 32 px from each edge on a phone (the 16 px gutter of `.mark-view` and the 16 px `--card-pad`, by the tokens; Task 3 measures it), so a stroke never starts in that zone. Not checked on a device (R2).
- **Mouse (desktop):** a press of the main button (`event.button === 0`) on a word and a drag across words is a stroke; a click is a tap. `user-select: none` is already set, so no text selection starts. Any other button is ignored. Scrolling with a wheel or a trackpad is not affected.
- **Pen:** as a finger (`pointerType === 'pen'`).

### 3.3 How a stroke runs (`src/utils/useBrush.js`, used by `MarkView`)
- **Start:** `pointerdown` on a word span (`[data-start]`, M3.2, a space span counts as its word) inside a post (`[data-post]`) records the pointer id, the post and the word under it (the *first word*). Nothing shows yet; this may still be a tap. `MarkView` calls `setPointerCapture(pointerId)` on its own root, so the moves and the lift reach it also outside the post (for a touch, the browser captures the pointer anyway; the hit-test below never reads `event.target`).
- **Hit-test:** each `pointermove` of that pointer is read once per animation frame (the latest position wins): `document.elementFromPoint(clientX, clientY)?.closest('[data-start]')`. A span of another post, a point between lines or outside any text gives nothing, and the stroke keeps the word it had. `caretPositionFromPoint` is not needed: the spans already carry the word offsets, which are UTF-16 code units of the post text from `wordsOf` (M3.3), so a stroke never cuts a word, an emoji or a surrogate pair (I8).
- **The stroke begins** when the finger reaches a word other than the first word. From then on:
  - the range is from the first word to the word under the finger, in text order: `start` is the smaller of the two starts, `end` the larger of the two ends. Sliding back makes it shorter again, as a native selection does, so an overshoot is fixed before lifting;
  - the range is the text's logical order, not the screen's, so in mixed Hebrew and English it can hold words that the screen shows elsewhere on the line. The preview shows exactly what will be saved (R9);
  - a range longer than 1000 UTF-16 units (the mark limit) is not taken: the preview stays at the last range that fit;
  - the preview is drawn by `MarkedText` as one more mark of the chosen kind, on top of every other mark in its range (a new prop `preview: { kind, start, end }`), with the kind's own look and no new token;
  - the `touchmove` guard of 3.2 is on.
- **Lift (`pointerup`):** the stroke's outcome (3.4) is applied and the preview goes. The `click` that a browser may send after it (on the common ancestor of the down and up targets) is swallowed: `MarkView` ignores the first `click` after a stroke, and the next `pointerdown` resets that.
- **Cancel:** `pointercancel` (the browser took the touch for a scroll or a zoom, or the system took it), a second pointer, Escape during a mouse drag, the page becoming hidden, or mark features stopping: the preview goes and nothing is written (I-B4).
- **A finger that never reaches a second word** is not a stroke. Its `click` is the tap of M3.3, by the code that runs today.
- A stroke can cross line breaks and empty lines inside its post (a line break between two words is fine, as in M3.3 rule 2). It never crosses into another post (I-B3).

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
- Marks of other kinds are never changed. Where the stroke overlaps one, both marks exist, and the drawing rule of M3.2 shows the one that starts later. To change a mark's colour, tap it and pick another colour in the dialog.
- Why join: one mark per phrase is what an AI app should fix as one piece, and it is how a tap grows a mark today (M3.3 rule 2), so the brush and the taps agree. "If I continue, I can mark more parts" is a second stroke: next to the first it joins it, elsewhere it is a new mark.
- Why the keeper is the first mark with a note: a note is the owner's own words, so the mark that carries one is the one that survives; the other notes are never dropped.
- Why no repaint: repainting would split or clear marks of another colour, with their notes, on a stroke that was only meant to add.

### 3.5 Writes per stroke (`src/utils/useMarks.js`)
- `create`: one `POST`, optimistic, as `create(spec)` does today (M3.3, "Writes are optimistic").
- `merge`: a new `merge(id, range, absorb)` of `useMarks`:
  - the screen shows the new range at once and hides the absorbed marks at once;
  - the keeper's `PATCH` goes through its queue, as `grow` does (400 ms after the last change, only after its `POST` has answered, the latest range wins);
  - once that `PATCH` has answered, one `POST /drafts/:id/marks/resolve` with every absorbed id, each one after its own `POST` has answered (an optimistic id becomes the server id first, `resolveId`). No toast on success;
  - any failure: the screen goes back to the server's state (the list is read again, so absorbed marks come back) and the danger toast of today: "Mark not saved. Check your connection." (or the server's words for a 403 or 409 with a code, marks plan Task 6).
- So a stroke makes at most one `POST`, or one `PATCH` and at most one resolve (I-B2). Existing routes only; the 100-mark limit is the route's (a `create` at 100 marks gets the 409 `too_many` words, as a tap does today).
- The poll (M3.7) already skips while a write waits or runs (`busy()`); nothing is written during the stroke, so a poll answer that lands during it only redraws the marks under the preview, and the outcome is worked out at the lift against the marks shown then.

### 3.6 A tap on a marked word (kept from the marks plan Task 5)
- Unchanged: a tap on a word inside a mark opens the mark dialog for that mark (M3.3 rule 1); the note is the "text on top". The dialog keeps its focus rule (M3.6: Save has the focus for a saved mark, so the keyboard does not cover the sheet; one tap on Note opens it).
- New, with `brush` on: the tap also tells the dialog which word was tapped. `tapOutcome` answers `{ type: 'open', id }` as today; `MarkView` calls `openMark(id, { word })` with the tapped word's offsets, and `MarksProvider` keeps the word in the dialog state, with the mark's range at that moment. A row of a marks list opens the dialog with no word (`openMark(id)`), and then there is no "Remove word".
- A stroke that starts on a marked word paints (3.4): only a tap opens the dialog.

### 3.7 Remove word (in the mark dialog)
- **Where:** one more dialog action, "Remove word", `danger-quiet`, in this array order: "Remove mark", "Remove word", "Cancel", "Save". On phones the Dialog shows the last one on top (Save, Cancel, Remove word, Remove mark); from 600 px they sit at the inline end.
- **When it shows:** the dialog was opened by a tap on a word (3.6), the mark is saved, the mark covers more than that one word, and the mark is still where it was when the word was tapped (a live update that moved it hides the button, as the word buttons' rule of marks plan Task 6 does).
- **What shows which word:** the dialog's quote shows the tapped word in bold (`<strong>`), so the person and a screen reader (the quote is read with the dialog) know which word goes.
- **What it does** (pure `withoutWord(text, range, word)` in `src/utils/markStroke.js`): the words of the post inside the range, before and after the tapped word, decide it:
  - nothing before it: the mark now starts at the next word's start (trim);
  - nothing after it: the mark now ends at the previous word's end (trim);
  - words on both sides: two marks (split). The left one keeps the mark's id and is `[start, end of the word before]`; the right one is new, `[start of the word after, end]`, with the same kind and the same note (a `note` mark needs its note, and the request was about the whole phrase).
  - The spaces and the edge punctuation next to the removed word leave with it. A mark that starts or ends inside a word (made in edit mode) keeps its partial edge word.
- **Like Save:** it also sends what else the dialog holds (a new colour, the note, a range the word buttons grew), with the word taken out of that range.
- **Writes:**
  - trim: one `PATCH` with `start`, `end` and `quote` (and `kind` or `note` when changed), through `update`, after the editor's flush, as the dialog's range `PATCH` does today;
  - split: first the `POST` of the right part (`createNow`), then the `PATCH` of the left part (`update`). A refused `POST` (the 100-mark limit, offline) changes nothing (I-B7). If the `PATCH` then fails, the new right mark is cleared at once with the resolve route, with no toast of its own, and the `PATCH`'s failure toast shows (also for a 404: the mark was cleared meanwhile, so its right part goes too). A `stale_text` answer to the split's `POST` shows the server's words, "The post text changed. Save, then mark again.", not the "Select the text again" words that `createNow` gives a selection (Task 4 adds an option for that).
  - With 100 marks on the draft a split cannot be saved: "Remove word" is disabled with the reason "At the limit of 100 marks" when the word is in the middle. A trim is never disabled by the limit.
- **After:** the dialog closes and the neutral toast "Word removed" shows. No second confirm: the dialog is the deliberate step and re-marking is one tap, as for "Remove mark" (M3.6).
- **Why a dialog action and not an erase mode:** it is the owner's own words ("when I click on it I can remove that word"), it is a single tap with no drag (WCAG 2.5.1 and 2.5.7), it adds no control to a toolbar with no room (3.8), and the dialog already is where a mark is changed.

### 3.8 Copy and room
| Where | Text | Limit |
|---|---|---|
| Toolbar hint, `brush` on | "Tap or swipe words: <UI label>" | One line at 320 px: the longest, "Tap or swipe words: Rephrase like me", is 36 characters at `--font-size-sm` (Task 3 measures it; if it wraps, the design role picks shorter words) |
| Toolbar hint, `brush` off | "Tap words: <UI label>" (unchanged) | |
| Dialog action | "Remove word" | Button: verb first, 2 words |
| Disabled reason | "At the limit of 100 marks" | |
| Toast after Remove word | "Word removed" (neutral) | |
| Admin flags page section | "Mark brush", description "Mark mode: swipe across words to mark them, and remove one word from a mark." | Section title 1 to 5 words; description at most 20 words |
- The toolbar line 1 is full at 320 px (220 px of swatches and about 61 px for Done in 288 px, M3.2), which is why the brush has no toggle and no eraser there.
- Every other text (failure toasts, the dialog, the list) is the marks plan's, unchanged. No Hebrew string in the web app (ui-design).

### 3.9 Accessibility
- WCAG 2.5.1 (pointer gestures) and 2.5.7 (dragging movements): every stroke has a single-pointer alternative, the taps of M3.3 (one tap per word, or a tap and the dialog's word buttons), which keep working unchanged (I-B5). "Remove word" is a single tap.
- Keyboard and screen readers: the marks list rows (M3.5) stay the keyboard path to every mark. A screen reader's double tap on a word sends a `click`, so it reaches the dialog with the tapped word and "Remove word" (VoiceOver and TalkBack: not checked). From the keyboard (a list row) there is no tapped word, so there is no "Remove word": the dialog's "Remove mark" and word buttons stay (R10, a question for the design role).
- `pinch-zoom` stays allowed on the text (WCAG 1.4.4); `touch-action: pan-y` alone would block it.
- No new tab stops, no new roles. The preview is visual only; nothing is announced, as for taps today.

### 3.10 Phones: what is already in place
- `user-select: none`, `-webkit-user-select: none` and `-webkit-touch-callout: none` on the text (M3.2) keep a held finger from starting a native selection or the iOS callout; nothing new is needed. `MarkView` also calls `preventDefault()` on `contextmenu` while `brush` is on, so a long press on Android opens no menu (not checked on a device).
- No haptics (section 2).

## 4. Data, REST, MCP and AI apps: no change
- No migration, no new route, no route change. A stroke is a `POST` or a `PATCH` plus a resolve, and a split is a `POST` plus a `PATCH`, all routes of the marks plan section 5. The server never reads `mark_brush` (only `/api/auth/me` answers it, through `FLAGS`).
- MCP: no tool, description, trigger, server instruction or result text changes (marks plan I7). A stroke makes an ordinary mark (word-snapped, one of the five kinds, at most 1000 units); a split makes two ordinary marks with the same note; `get_draft` lists them as it lists any mark, as text and as JSON, in English and Hebrew, for every client (marks plan section 6, I9, I11). `tests/api/mcp-marks.test.js` and `tests/api/mcp-discovery.test.js` pass unchanged.
- Client matrix (`docs/architecture/client-matrix.md`): no row or cell changes; no AI app sees anything new. Task issues carry `Clients and languages: none (web app only; no MCP, REST or result change) / EN; matrix rows: none`.
- Capabilities (`docs/architecture/capabilities.md`): no row changes. The brush and "Remove word" are new ways to use "Add or change a mark" and "Clear marks" in the UI, which REST already has, with the MCP cell `no: the user adds marks in the browser; an AI app fixes and clears them` as it is.
- Sealing, locking, view-as, sharing and history: unchanged (marks plan section 7); every write goes through the same routes.

## 5. Feature flag
`server/admin/flags.js` `FLAGS` gets, appended at the end (`tests/api/flag-conformance.test.js` reads `FLAGS[3]` by index):
`{ name: 'mark_brush', chooser: 'admin', values: ['off', 'on'], meaning: 'Mark mode: swipe a finger or the mouse across words to mark them in one stroke, and remove one word from a mark in its dialog. Needs marks on. off keeps mark mode tap only.' }`
- A new flag, not a third value of `marks`: the server reads `marks = 'on'` in SQL in `server/routes/marks.js` and twice in `server/routes/drafts.js` (`has_marks`, `mark_count`), and a value `brush` would need every one of them changed for a change the server does not see. The stack contract (`feature-flags` skill) has named values with the first as the default: `off, on` is that.
- No seed row, so it reads as audience `admin` with `off`: nobody gets it until the admin sets it. It does nothing while `marks` is off.
- The admin page `/admin/flags` gets a "Mark brush" section after "Marks", with Off and On and the audience, laid out like "Marks". `admin_list_flags` and `admin_set_flag` pick it up from `FLAGS`.
- Rollout (Shaked's step, in the Handoff of Task 3 and again in Task 5): on preview, as the admin, `mark_brush` value `on`, audience `admin` (with `marks` on); try it on the phone (`try-preview`); then audience `all` in production, after `marks`.
- Removal: once both flags are at `all` for 30 days the audit lists it (stack rule); removing it is a later task.

## 6. Invariants (checked at every checkpoint)
From the marks plan, where they apply (their text is in its section 9): **I1** (a mark write never changes the draft or makes a revision), **I3** (no plain quote or note in SQL with sealing on), **I4** (a locked draft has no marks), **I5** (`marks` off: no mark UI), **I6** (owner only), **I7** (no new MCP tool; no tool text change at all in this plan), **I8** (`anchorMark` is the only anchoring code; offsets are UTF-16 units of the stored text), **I9** and **I11** (unchanged, because no server text changes), **I10** (ui-design). I2 is not touched (no server change).

New:
- **I-B1** No change under `db/`, `api/`, `server/` other than `server/admin/flags.js` and the `flags` wording of `server/openapi.js`. No MCP result changes: `tests/api/mcp-marks.test.js` passes unchanged.
- **I-B2** A stroke writes at most one `POST`, or one `PATCH` and at most one resolve call. A "Remove word" writes one `PATCH`, or one `POST` and one `PATCH` (and one resolve only to undo a half-done split).
- **I-B3** A stroke never crosses posts, never cuts a word, never passes 1000 UTF-16 units, never changes or clears a mark of another kind, and never clears a mark that has a note.
- **I-B4** A stroke that is cancelled (`pointercancel`, a second pointer, Escape, the page hidden) writes nothing and leaves no preview.
- **I-B5** Taps do exactly what M3.3 says, with the flag on or off; the only `click` ignored is the one right after a stroke.
- **I-B6** `mark_brush` off, or mark features not available: mark mode renders and behaves as on `main` (no pointer handlers, `touch-action: manipulation`, the old hint, no "Remove word").
- **I-B7** "Remove word" never loses a note or the colour: both parts of a split carry them, and the right part's `POST` goes before the left part's `PATCH`, so a refused `POST` changes nothing.
- **I-B8** With the flag on, a vertical swipe that starts on the text still scrolls the page.

## 7. Risks and open questions (each with the default taken)
| # | Risk or question | Default |
|---|---|---|
| R1 | `touch-action: pan-y pinch-zoom` behaves as 3.2 says (a sideways start gets every move of the touch; an up or down start scrolls) in iOS Safari and Android Chrome. This is how sideways carousels work, but MDN and caniuse could not be fetched from this session (the network refused the host), so it is not checked here or on a device. | Task 3 tests it in Chromium with real touch input (CDP); Shaked's phone try after Task 3 is the check for iOS. If a phone scrolls on a sideways stroke or never scrolls, a follow-up adds a "Brush" switch at the end of the hint line that turns one-finger scrolling off on the text (`touch-action: pinch-zoom`), and the tap path keeps working meanwhile. |
| R2 | The system Back swipe from a screen edge takes a stroke. | Text is at least 32 px from the edges on phones (Task 3 measures it). Not checked on a device. |
| R3 | A diagonal thumb stroke is taken for a scroll. | Then `pointercancel`, nothing is written, and the page scrolls a little. The hint says "swipe"; taps always work. |
| R4 | A scroll that starts sideways by accident makes a mark. | A stroke begins only when the finger reaches a second word. A wrong mark is one tap and "Remove mark". |
| R5 | Joining loses a note. | Never: a mark with a note is never absorbed (I-B3); the keeper is the first mark with a note. |
| R6 | A split at 100 marks. | "Remove word" disabled for a middle word, "At the limit of 100 marks"; a trim still works. |
| R7 | A split half done (the `POST` worked, the `PATCH` failed). | The new right mark is cleared at once; if that also fails, the list is read again and both show; the owner removes one. |
| R8 | Redraws during a stroke. | One redraw of one post per word change (the hit-test runs once a frame), not per `pointermove`. |
| R9 | Mixed Hebrew and English: a sideways stroke covers a logical range that holds words the screen shows elsewhere. | Accepted: native selection does the same, and the preview shows what will be saved. |
| R10 | From the keyboard there is no "Remove word" (a list row has no tapped word). | Accepted for now: "Remove mark" and the word buttons remain; a question for the design role (section 11). |
| R11 | Playwright cannot show iOS behaviour (no WebKit project in `playwright.config.ts`). | Chromium with CDP `Input.dispatchTouchEvent` for touch; whether that input goes through touch-action and scrolling as a finger does is not checked: if the vertical-swipe case does not scroll, the test says so and the check is Shaked's. |
| R12 | A stroke that starts on a marked word paints instead of opening the dialog. | Accepted: a tap opens it (3.6); a stroke is a deliberate move. |
| R13 | Overlapping marks of different colours after strokes. | The drawing rule of M3.2 already handles overlap, and the list shows both. AI apps get both, each with its meaning. |
| R14 | The click a browser sends after a stroke makes a tap mark too. | It is swallowed (3.3); the next `pointerdown` resets it, so a real tap is never lost. |
| R15 | The extra `touchmove` listener slows scrolling. | It is on the mark view only, only with the flag on, and returns at once unless a stroke runs. |

## 8. Tasks (one PR each)
Each PR adds `docs/changelogs/<UTC YYYYMMDD-HHMMSS>-<slug>.md` (a picture line when it is visible, `docs/operations/changelog.md`), updates `docs/features/draft-marks.md`, runs `npm run docs:refresh` and `npm run precommit:checks`, and ticks its box in section 12.

| Task | Needs | After it |
|---|---|---|
| 1 flag `mark_brush` | none | the admin can turn it on; nothing else visible |
| 2 stroke rules and writes | none | nothing visible (pure rules and `useMarks.merge`, unit-tested) |
| 3 the brush in mark mode | 1, 2 | **Shaked can mark with a finger** (try-preview handoff) |
| 4 Remove word | 3 | one word comes out of a mark |
| 5 finish | all | rollout handoff |

Tasks 1 and 2 can run side by side: they share no source file. Two tasks side by side both edit section 12, the Deviations list and the feature doc: update the branch by merging `main` and keep both sides' lines.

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
  - `src/utils/markStroke.js` (new): `strokeRange(text, first, current)` (the range of 3.3, or `null` past 1000) and `strokeOutcome` (3.4). `withoutWord` comes in Task 4.
  - `src/utils/useMarks.js`: `merge(id, range, absorb)` (3.5), with a quiet clear (resolve, no toast) that Task 4 reuses; `MarksProvider` passes it on (`src/utils/marksContext.js`, and `merge` added to the `NONE` value).
- Acceptance: every rule of 3.4 and every write of 3.5, through the hook; I-B2 and I-B3 for strokes.
- Tests:
  - `tests/unit/markStroke.test.js` (new): `strokeRange` forwards, backwards (an RTL stroke ends before it starts in offsets), across a line break and an empty line, over an emoji (offsets after it), and `null` past 1000; `strokeOutcome` rules 1 to 4: no mark near, a mark of the kind before, after, under and on both sides, two marks bridged (absorb), a keeper chosen by its note, a noted mark left alone, another kind left alone, the 1000 limit, a stroke inside a mark (none), `note` merges with no dialog.
  - `tests/unit/useMarks.test.js`: `merge` shows at once and hides the absorbed marks; one `PATCH` after 400 ms, then one resolve with every absorbed id; an absorbed mark whose `POST` is in flight is resolved by its server id after it answers; a failed `PATCH` or resolve reads the list again (the absorbed marks come back) and shows the toast; the poll does not run while the merge waits.
- Handoff: none.

### Task 3: the brush in mark mode (needs Tasks 1 and 2; the first task Shaked can use)
- Files:
  - `src/utils/useMarkMode.js` (`brush`, 3.1);
  - `src/utils/useBrush.js` (new: pointer handling, the per-frame hit-test, pointer capture, cancel, the `touchmove` guard and the swallowed click of 3.2 and 3.3; it answers the preview range and calls back on the lift);
  - `src/components/MarkView.jsx` (`ModeBody` passes `mode.brush`; `MarkView` uses `useBrush` when `brush` is on and applies `strokeOutcome` with `create`, `merge` or `openNew`; `contextmenu` prevented, 3.10);
  - `src/components/MarkedText.jsx` and `.css` (the `preview` prop; the class `marked-text--brush` with `touch-action: pan-y pinch-zoom`);
  - `src/components/MarkToolbar.jsx` (the hint of 3.8 when `brush` is on).
- Keep `DraftEditorBody` and `MarkView` under the lint complexity limit (20): the pointer logic lives in `useBrush`, the rules in `markStroke.js`.
- Acceptance:
  - with `brush` on: a sideways stroke across words previews and saves one mark per 3.4, a vertical swipe on the text scrolls and saves nothing, a tap does what M3.3 says, a stroke stays in its post, a second pointer or a cancel saves nothing;
  - with `brush` off: I-B6 (the same DOM classes, no listeners);
  - the hint fits one line at 320 px; no sideways scroll at 390, 375 and 320 px; the text is at least 32 px from each screen edge at 390 px.
- Tests:
  - `tests/unit/useBrush.test.js` (new, synthetic `PointerEvent`s and a stubbed `elementFromPoint`): begins only on a second word, the range follows the finger and shrinks back, ignores another post, stops at 1000, cancel paths of I-B4, the swallowed click and its reset, the `touchmove` guard calls `preventDefault` only during a stroke, a mouse button other than the main one does nothing.
  - `tests/unit/MarkedText.test.jsx` (the preview on top of other marks; the brush class only with `brush`), `tests/unit/MarkToolbar.test.jsx` (both hints), `tests/unit/useMarkMode.test.js` (`brush` needs both flags and `marksAvailable`), `tests/unit/DraftEditor.markMode.test.jsx` (flag off: the `main` DOM).
  - `tests/e2e/draft-marks.spec.ts` (turn `mark_brush` on in `beforeAll` and off in `afterAll`, like `marks`), at 390 x 664 on the Hebrew draft:
    - a sideways touch stroke over three words (CDP `Input.dispatchTouchEvent` on the Chromium project): the API has one mark with that quote; `window.scrollY` did not change;
    - a vertical touch swipe that starts on a word: `window.scrollY` changed and the API has no new mark (if CDP touch does not scroll at all, mark this case `test.fixme` with the reason and say so in the PR: R11);
    - a second stroke next to the first: still one mark, longer (the API);
    - a stroke that bridges two marks of the chosen kind: one mark, the other cleared (the API);
    - a mouse drag (`page.mouse`) at 1280 x 800: one mark;
    - a tap still makes a one-word mark;
    - one RTL screenshot during a stroke (the preview), light and dark.
- Handoff: rollout steps of section 5 and the `try-preview` label, with the phone checks: on his iPhone and Android phone, a sideways stroke marks and does not scroll, an up or down swipe on the text scrolls, a long press shows no callout or menu, a stroke near the screen edge does not go Back (R1, R2).

### Task 4: Remove word (needs Task 3)
- Files:
  - `src/utils/markStroke.js` (`withoutWord`, 3.7);
  - `src/components/MarkView.jsx` (`openMark(id, { word })` when `brush` is on) and `src/utils/marksContext.js` (the dialog state keeps the word and the mark's range at the tap);
  - `src/components/MarkDialog.jsx` and `.css` (the bold word in the quote, the "Remove word" action and its rules, the trim and split writes of 3.7 in `MarkDialogHost`);
  - `src/utils/useMarks.js` (`createNow` gets an option to keep the server's `stale_text` words, 3.7).
- Acceptance: every rule of 3.7; I-B7; the toast "Word removed"; no "Remove word" from a list row, for a one-word mark, for a moved mark, or with `brush` off.
- Tests:
  - `tests/unit/markStroke.test.js`: `withoutWord` for the first, last and a middle word, a one-word mark (`all`), punctuation next to the word, a mark that starts or ends inside a word, Hebrew and an emoji.
  - `tests/unit/MarkDialog.test.jsx`: when the action shows and when it does not; the order of the actions; the bold word; trim sends one `PATCH`; split sends the `POST` then the `PATCH`, with the kind and the note on both; a refused `POST` sends no `PATCH`; a failed `PATCH` clears the new mark; "At the limit of 100 marks" for a middle word at 100 marks, and not for an end word.
  - `tests/e2e/draft-marks.spec.ts`: mark four words with a stroke, tap the third, "Remove word": the API has two marks with the same kind and note and the right quotes; tap the last word of the left one, "Remove word": one word shorter; the bottom sheet's actions are all on screen at 390 x 664 (bounding boxes), light and dark screenshots of the dialog.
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
4. Check invariants I1, I3 to I11 (as listed in section 6) and I-B1 to I-B8 one by one. For each, say in the PR body how it was checked: the test name, or "not affected".
5. Check that the next task's assumptions still hold (names, files, the hook's answers). If not, fix that task's text in this file in the same PR.
6. Confirm that the client matrix and the capabilities table are unchanged (section 4), and that no MCP test file changed.
7. Write in the PR body: "Checkpoint: plan re-read, Task <n> ticked, <k> deviations, invariants checked."

Deviations:
- (none yet)

### Design review (fable)
Pending, before Task 1. The planner asks the design role to rule on:
1. Drag against scroll (3.2): the direction rule with `touch-action: pan-y pinch-zoom` and no switch, against a "Brush" switch or a long press. Is the fallback of R1 the right one?
2. The range while the finger is down (3.3): from the first word to the word under the finger (it shrinks when the finger goes back), against every word passed (it never shrinks).
3. Strokes over marks of another colour (3.4): leave them (overlap), against repaint (split or clear them).
4. "Remove word" (3.7): a dialog action that saves at once, against a pending change in the body row with the word buttons that goes with Save; the sheet height at 390 x 664 with four actions.
5. The hint "Tap or swipe words: <UI label>": the verb, and whether it fits one line at 320 px.
6. The preview's look during a stroke: the kind's own look (as specified), or a lighter "not saved yet" look (a new token).
7. The keyboard path for removing a word (R10): accept, or add "Remove first word" and "Remove last word" to the dialog for a mark opened from a list row.
8. Focus when a tap opens a mark with no note: Save (as today), or the note, since the owner's "add text on top" comes from that tap.
9. A stroke in the Note colour that makes a new mark opens the dialog on lift (3.4 rule 1): confirm.

## 12. Status
- [ ] Task 0: this plan (docs only)
- [ ] Task 1: the `mark_brush` flag
- [ ] Task 2: stroke rules and writes
- [ ] Task 3: the brush in mark mode
- [ ] Task 4: Remove word
- [ ] Task 5: finish
