# Plan: mark what the AI should fix (mark mode and notes)

Owner: Shaked. Planner: Opus, 2026-12-18. Status: done (Tasks 0 to 9 built, 2026-12-19; Task 9's PR #1005); the rollout (section 8) and the Grok hand check (6.2) are Shaked's steps. Design check: done on 2026-12-18, before Task 1, by the design role (fable, `.claude/rules/stack-models.md`). Its changes are the "Design review (fable)" lines under "Deviations" (section 11).
Implementers: Sonnet, one task per PR. Each PR body says `Implements docs/plans/draft-marks.md Task <n>`, which is needed for the net-lines rule.

## 1. Goal

Shaked writes Hebrew drafts, mostly on a phone. He wants to point at words and say what is wrong with them, without editing. Claude then reads the marks through the connector, fixes the text and clears the marks.

His words (2026-12-18, lightly cleaned):
- "I get into a draft, and instead of being in a mode where I can edit the text, I'll just see it as is, but I'll be able to mark it easily without doing anything sophisticated with the finger or the touch. Just touch, but very simple."
- "Everything I mark will be what you need to fix, and then I can have multiple colors. One color is gonna be fix the Hebrew. One is replace the phrasing, think like me, and put like 5 options that I constantly mention."
- "Second feature is where I am in edit mode, and I can mark something so that you know that I mean something else. I can mark it and then say what I want, explicitly."
- "The second feature should also be possible in the first one: I mark it like a marker, I color the thing, and then I have a pop-up where I just put the text. The most simple thing."

Done means:
1. Mark mode shows the draft read-only. Tapping a word colours it with the chosen colour, and tapping the word next to a mark of that colour grows the mark. The Note colour opens a pop-up for the note at once: he types and presses Enter. Tapping a marked word opens the same pop-up, where the colour or note can be changed or the mark removed.
2. In edit mode, he selects text natively, taps "Mark text" under that post, and gets the same pop-up, with Note chosen.
3. Claude and every other AI app that uses the connector (Grok, ChatGPT, Codex and the rest) reads every open mark, with what its colour means and its note, in English and Hebrew, as plain text in the tool result. It fixes the text and clears the marks in the same call.
4. UI, REST and MCP stay aligned (AGENTS.md). MCP calls the REST routes in-process, and so does the UI.

## 2. Mark kinds: 5 fixed colours

The labels are fixed and live in one place, `src/utils/markKinds.js`, which the server and the browser share. "My note" covers anything the presets do not, so the labels are not editable (not worth building). Adding a kind later is a code change only: the database has no check on `kind`.

| id | UI label | Short | Underline | Claude reads (EN) | Claude reads (HE) | HE label |
|---|---|---|---|---|---|---|
| `hebrew` | Fix the Hebrew | Hebrew | solid | Fix the Hebrew: grammar, spelling, gender and number agreement and natural word order. Keep the meaning and every word that is already right. | לתקן את העברית: דקדוק, כתיב, התאמה במין ובמספר וסדר מילים טבעי. לשמור על המשמעות ועל כל מילה שכבר נכונה. | לתקן עברית |
| `voice` | Rephrase like me | My voice | wavy | Rephrase in the author's voice: think like the author and match the tone and words of the rest of the draft. Same idea, new wording. | לנסח מחדש בקול של הכותב: לחשוב כמוהו ולהתאים לטון ולמילים של שאר הטיוטה. אותו רעיון, ניסוח חדש. | לנסח כמוני |
| `shorter` | Make it shorter | Shorter | dashed | Make it shorter: fewer words, the same meaning. | לקצר: פחות מילים, אותה משמעות. | לקצר |
| `clearer` | Make it clearer | Clearer | dotted | Make it clearer: a reader should get it on the first read. | להבהיר: שקורא יבין את זה בקריאה הראשונה. | להבהיר |
| `note` | My note | Note | double | Do what the user's note says for this text. | לעשות מה שכתוב בהערה של המשתמש לגבי הטקסט הזה. | הערה שלי |

- Any kind may carry a note (optional). A `note` mark always has one: the pop-up opens at once, and the dialog and the routes refuse a `note` mark with an empty note.
- "UI label" is the text in the toolbar hint, the dialog and every accessible name. "Short" is the text in the marks list rows (3.5).
- Order of the swatches: as in the table. The first time, the selected kind is `hebrew`. After that, the last kind used is remembered on the device (`localStorage['xt-mark-kind']`).
- Interface text is English (ui-design: no Hebrew strings in the web app). The Hebrew is only in what Claude reads.

### Colour tokens (`src/styles/tokens.css`, the only place for colour)
Each kind has `--color-mark-<id>` (the soft background behind marked text) and `--color-mark-<id>-line` (the underline and the swatch fill). Starting values, light then dark:

| Token | Value |
|---|---|
| `--color-mark-hebrew` / `-line` | `light-dark(#fef08a, #4a3c00)` / `light-dark(#a16207, #facc15)` |
| `--color-mark-voice` / `-line` | `light-dark(#bfdbfe, #13315c)` / `light-dark(#1d4ed8, #7cb3ff)` |
| `--color-mark-shorter` / `-line` | `light-dark(#bbf7d0, #0d3b24)` / `light-dark(#15803d, #4ade80)` |
| `--color-mark-clearer` / `-line` | `light-dark(#fed7aa, #4a2508)` / `light-dark(#c2410c, #fb923c)` |
| `--color-mark-note` / `-line` | `light-dark(#fbcfe8, #4a1035)` / `light-dark(#be185d, #f472b6)` |
| `--line-height-loose` | `2` (the text in mark mode, so each word is a bigger tap target) |

- The values must pass `tests/unit/contrast.test.js`. Add these 30 pairs to `PAIRS`, and change its count check from 51 to 81:
  - `text` on each of the 5 mark backgrounds: at least 4.5:1.
  - Each `-line` colour on its own mark background (the underline is drawn on it): at least 3:1.
  - Each `-line` colour on each of the 4 `SURFACES`: at least 3:1 (non-text contrast, WCAG 1.4.11).
- The design review ran the test's own formula on the values above, both themes and both skins: all 30 pairs pass (the lowest is 3.83:1, the `clearer` line on its light background).
- Never put `--color-text-soft` on a mark background: it is 4.30:1 on the dark `hebrew` background in the Rare skin.
- Adjust a value, never the hue, if a pair fails. The Rare look inherits these tokens; no override is needed.
- Colour is never the only signal (WCAG 1.4.1): each kind has its own underline style, a swatch shows that underline (3.2), and the toolbar, the dialog and the marks list name the kind in text.

## 3. UX spec

### 3.1 Where it shows
- Mark features are available only when all of these hold:
  - `user.flags.marks === 'on'` (from `/api/auth/me`);
  - the draft is not locked and not published;
  - the screen is not a cached copy (`fromCache`).
  Otherwise nothing of marks shows and no marks request is made (a control that can never apply on a screen is hidden, per ui-design).
- Entering: a text `Button size="sm"` "Mark words", in one `Inline gap={2}` row with the Lock button, at the top of the main panel in edit mode.
  - It is not a header action. Measured at 390 px: the phone bottom bar already holds History, Share, Export, Publish, Sign out and the hide tab, with 35 px free, so a 44 px icon does not fit; and the bar can be hidden. `LockDraftButton` sits in the body for the same reason. Beside the Lock button the two fit on one row down to 320 px (measured).
  - `disabledReason` "Resolve the conflict first" while the conflict banner is open. Plain `disabled` while a lock or unlock runs (`swapping`).
- Leaving: "Done" in the mark toolbar (3.2).
- The mode is remembered per device (`localStorage['xt-draft-mode']`, `edit` or `mark`, default `edit`), so a draft opens in the mode he used last. A stored `mark` is ignored while mark features are not available. The screen goes back to edit mode when they stop being available or a conflict opens.
- Entering mark mode first waits for any pending save (the editor's flush, as `flushForSwap` does), with the button `loading`, so mark mode shows saved text. If the save fails, the screen stays in edit mode with the danger toast "Your edits could not be saved. Try again."
- The mode state, its storage and these rules live in `src/utils/useMarkMode.js`. `DraftEditor` only calls it (lint complexity limit).

### 3.2 Mark mode screen (390 x 664)
- `MarkView` takes the place of the Lock row and `ThreadComposer`. The thread shows as read-only post cards. Each card has the post number (`bdi`, as in PostBox), the text and the post's marks list (3.5). There is no textarea, drag handle, post toolbar, image or embed: mark mode is about the words.
- The text sits in a `<p>` with `white-space: pre-wrap`, `--font-size-lg` and `--line-height-loose`.
  - Its `dir` follows the same rule as the edit textarea (`detectRTL` in PostBox, moved to `src/utils/textDir.js` and used by both). `dir="auto"` would turn a Hebrew post that starts with an English word left to right, and mark mode must show the text as edit mode does.
  - It sets `user-select: none`, `-webkit-user-select: none` and `-webkit-touch-callout: none`, so a long press starts no native selection. `touch-action: manipulation` removes the tap delay.
- Marked ranges are `<mark class="mark mark--<id>">`: the kind's background, a `--border-width-strong` underline in the kind's style and `-line` colour, `text-decoration-skip-ink: none`, `--radius-sm` and `box-decoration-break: clone` (a mark that wraps keeps its shape on each line). Never use `bdi` there: it would isolate the text and change the visual order of mixed Hebrew and English.
- `MarkedText` takes the text and ranges that are already anchored (`[{ id, kind, start, end }]`); it does not call `anchorMark` itself. Only `ok` and `moved` marks are drawn; `stale` ones show in the list only.
- Marks can overlap (edit mode can make them). `MarkedText` splits the text at every mark edge. A piece under two marks shows the mark that starts later, and a tap on it opens that mark.
- Each word (3.3) is a `<span data-start data-end>`. Each run of spaces is a span too, with the offsets of the word before it (of the word after it when no word comes before), so a tap between two words still hits a word. Both get `padding-block: var(--space-1)`, so nearly the whole 36 px row is a target. One click handler on `MarkView` reads the target (event delegation). A scroll does not fire a click.
- Tap targets: words are inline text, which WCAG 2.5.8 exempts. Every other control in this mode is at least 44 px.
- `MarkToolbar` is passed to `PageHeader` through a new prop `below`: a node rendered last inside the header, under the status, so it sticks with the sticky header. Add the prop's row to `docs/architecture/ui-components.md`.
  - Why not a second sticky bar: the sticky header is 182 px high on a phone (measured), and `--header-h` (64 px) is only its top row. A bar stuck at `--header-h` would sit on the title.
  - Line 1: `SwatchPicker` (5 swatches), then a text `Button size="sm"` "Done" at the inline end. Done leaves mark mode.
  - Line 2: one `--font-size-sm` line, "Tap words: <UI label of the selected kind>".
  - `SwatchPicker` (`src/ui`, props `{ legend, value, options: [{ value, label }], onChange }`): a radio group of native radios, as `SegmentedControl` does, with the legend visually hidden and each radio named by its UI label. A swatch is a 44 x 44 cell with no gap to the next one. Inside it is a small sample of marked text: the letters "Aa" (`aria-hidden`) on the kind's background with the kind's underline. The checked swatch has a `--border-width-strong` `--color-accent` ring around the sample. Focus-visible shows the base focus ring on the cell.
  - The header with the toolbar is about 255 px high, which leaves about 350 px of text (10 rows) on a 664 px phone with the 56 px bottom bar (section 12, R20).
  - Measure at 390, 375 and 320 px: no sideways scroll. At 320 px line 1 is 220 px of swatches plus about 61 px for Done, in 288 px (measured in a mock).

### 3.3 Tap rules (pure reducer `src/utils/markTap.js`, unit-tested)
Words come from `wordsOf(text)` in `src/utils/markWords.js`. A word is a run of non-space characters (`/\S+/gu`), with brackets, quote marks and sentence punctuation trimmed from both ends (`[\p{Ps}\p{Pe}\p{Pi}\p{Pf}.,;:!?…"]`). A run made only of those characters stays whole. So `צה"ל,` gives `צה"ל`, `(שלום)` gives `שלום`, and `בית־ספר`, `ה-AI`, a link and an emoji are one word each. `Intl.Segmenter` is not used: it splits `ה-AI` and a link into several tiny targets, and its answers change between browser versions. Offsets are UTF-16 code units of the post text.

1. Tap a word inside a mark: the mark dialog opens for that mark.
2. Tap an unmarked word right before or right after a mark of the selected kind (the previous or next word of the post; a line break between them is fine): that mark grows to cover the word and what is between. If marks of the selected kind touch it on both sides, the earlier one grows. This holds for `note` too, with no dialog.
3. Tap any other unmarked word: a new mark of the selected kind on that word. For `note` nothing is saved yet: the mark dialog opens at once on that word with the note field focused (the owner's "pop-up where I just put the text"). Save creates the mark; Cancel leaves no mark.
4. A tap on a space counts as a tap on the word before it (3.2). A tap on an empty line or on the gap between posts does nothing.

There is no "active" mark and no hidden state: what a tap does depends only on what is on the screen and the selected colour, like a highlighter. There is no long press, no drag and no double tap. Why words and not characters: the owner asked for "just touch, nothing sophisticated", and a fingertip cannot pick characters in 18 px text. A phrase is 1 tap per word. For a note on a phrase: write the note on the first word, then tap the next words (rule 2), or use "Add word after" in the dialog. Character-precise marks come from edit mode's native selection (3.4).

Writes are optimistic:
- A new mark (any kind but `note`) shows at once and is sent with `POST`.
- Grow taps update the screen at once. The `PATCH` for one mark is sent 400 ms after the last tap, and only after its `POST` has answered (one queue per mark, the latest range wins).
- On failure the screen goes back to the server's state and shows a danger toast: "Mark not saved. Check your connection." There is no offline queue.

### 3.4 Edit mode
- Each post's toolbar (`ToolbarActions` in PostBox) gets a text `Button size="sm"` "Mark text" with `ariaLabel` "Mark text in post N". It is text, not an icon: a highlighter is not one of the known icons in ui-design, so no icon is added.
- `.post-toolbar` gets `flex-wrap: wrap` and `gap: var(--space-2)`: at 320 px, with a post over the limit, the button and the counter do not fit on one row (measured: 23 px over). No sideways scroll at 320 px.
- The button is always enabled while mark features are available. The selection is not tracked into state: selection events differ between iOS Safari and Android Chrome, and a wrong disabled state would block the feature on that phone.
- The selection is read on `pointerdown`, before the tap can blur the textarea or collapse the selection. The button sits in a `<span onPointerDownCapture={remember} onMouseDown={(event) => event.preventDefault()}>`:
  - `remember` stores `{ start: selectionStart, end: selectionEnd }` of that post's textarea in a ref;
  - preventing `mousedown` keeps the focus and the visible selection in the textarea where the browser allows it. Nothing depends on that.
- On click (it uses the range stored at the press, once; Task 7: `remember` also runs on the `keydown` that presses the button. Only a click with no press recorded before it, as from a screen reader's browse mode, reads the selection at click time):
  1. Trim spaces at both ends and take the quote from the local text. If nothing is left, show the toast "Select text in the post first." and stop. If more than 1000 characters are left, show the toast "Select at most 1000 characters." and stop (Task 7).
  2. Open the mark dialog at once on the unsaved mark, with kind `note` and the note field focused. It must open in the same tap: a phone shows the keyboard only for a focus made during the tap, not after a network wait.
  3. Save: wait for the pending save (flush), then `POST`. Cancel: nothing is saved.
- A 409 `stale_text` answer (the text changed during the save) shows the toast "The post changed. Select the text again."
- There is no highlight inside the textarea (a mirror layer is fragile with RTL and auto-resize). Marks show in the list under the post (3.5), which re-anchors live from the text being typed.

### 3.5 Marks list under each post (both modes)
`PostMarks` has its own markup and CSS (`src/components/PostMarks.css`, tokens only). It does not use `List`, whose rows cannot be buttons. It is a `<ul>` of the post's open marks, in text order, hidden when there are none. Each row is one `<button>`, at least 44 px high, that opens the mark dialog:
- Line 1: the swatch sample (as in `SwatchPicker`, decorative), the Short label, then the quote on the rest of the line with ellipsis, `dir="auto"`. A `Badge tone="warning"` "Text changed" follows when `anchorMark` says `stale`.
- Line 2, only when there is a note: the note, one `--color-text-soft` line with ellipsis, `dir="auto"`.

The row's accessible name is "<Short>, <UI label>: <quote>": it starts with the words the row shows (WCAG 2.5.3, label in name; validator ruling on Task 6). The list is also the keyboard and screen-reader path to every mark, because the word spans in mark mode are not tab stops.

Marks whose post was removed (`gone`) show in one more `PostMarks` list after the last post, under the `--font-size-sm` heading "Marks on removed posts".

### 3.6 Mark dialog (`MarkDialog`, the existing `src/ui/Dialog`, default placement)
- Under 600 px the Dialog is a bottom sheet, and the phone keyboard covers its lower half. So the body order below is fixed: the quote and the note stay above the keyboard.
- Title: "Mark".
- Body, top to bottom:
  1. The quote in a `blockquote dir="auto"`, at most 2 lines.
  2. A `<form onSubmit={save}>` with `Field label="Note" help="What should change here?"` and an `Input` (`maxLength={1000}`; `dir="auto"` is its default). One line on purpose: Enter on the phone keyboard submits the form, which is Save. No new component.
  3. `SwatchPicker`, and under it one `--font-size-sm` line with the UI label of the chosen kind.
  4. "Add word before" and "Add word after" in one row (Task 6): secondary, `size="sm"`. Disabled at the start or end of the post with the reason "Start of the post" or "End of the post", and with "At the length limit" when one more word would pass 1000 characters. They grow the mark by one word (3.3) and work in both modes. The change is sent with Save.
- Focus (Dialog focuses the action that has `autoFocus`, else the first control):
  - a new note mark (3.3 rule 3, and 3.4): no action has `autoFocus`, so the Note input gets the focus and the keyboard opens;
  - an existing mark: Save has `autoFocus: true`, so the keyboard does not cover the sheet.
- `actions`, in this array order: "Remove mark" (`danger-quiet`, only for a saved mark), "Cancel", "Save" (`primary`). Dialog shows the last one on top on phones (Save, Cancel, Remove mark) and at the inline end from 600 px.
- Save has `disabledReason` "Write a note first" while the kind is `note` and the note is empty.
- Save sends `POST` for an unsaved mark and `PATCH` with what changed for a saved one. A `404` shows the toast "This mark was already cleared." and closes the dialog.
- Cancel, Escape and the scrim close without changes. An unsaved mark then does not exist; a mark made by a tap stays, and Remove removes it.
- Remove sends `POST /drafts/:id/marks/resolve` with this id, closes the dialog and shows the toast "Mark removed". There is no second confirm: the dialog is the deliberate step, and re-marking is one tap. If the validator asks for `useConfirm`, use it only when the mark has a note (deviation log).
- The dialog is modal: `#root` is inert, so the text behind it cannot be tapped. That is why the grow buttons are inside it.
- Copy limits: the dialog body is under 30 words (the quote is user text), and every button is text.

### 3.7 Live updates and Claude's fixes
- `useMarks(draftId, { enabled })` loads `GET /drafts/:id/marks` when the editor opens.
- It polls the same route with `If-None-Match` every 4 s, only while the page is visible and the draft has at least one open mark. After 2 min with no change and no input it polls every 15 s, and after 10 min it pauses until input. These are the same constants as `useDraftLive` (`FAST_MS`, `SLOW_MS`, `SLOW_AFTER_MS`, `STOP_AFTER_MS`); import them from there. Today they are not exported: Task 5 exports them.
- With no open marks it never polls. Only the owner adds marks, so a new mark from another device shows on reload or on a visibility change, which triggers one check.
- Marks Claude clears disappear on the next poll. The text Claude changed arrives through the existing live update. The browser re-anchors every mark against the text it holds (`anchorMark`).
- Marks are never written to IndexedDB (`draftCache`).

### 3.8 How AI apps see marks
See section 6: every MCP client gets the marks as text and as JSON, and other agents use the REST routes. The share page, exports, the MCP thread view and duplicates never include marks.

## 4. Data model

### 4.1 Migration `db/migrations/026_draft_marks.sql`
```sql
-- Draft marks (docs/plans/draft-marks.md Task 1): words the owner marked for the AI to fix, with a kind and a note.
-- quote and note hold draft text: the server seals them with the user's key on write, like post text (server/routes/marks.js).
-- They are draft columns for the leak scan and go with the draft (on delete cascade). No revision, no version: a mark write
-- never touches the drafts row. Additive and idempotent. Rollback: older code never reads this table.
set local lock_timeout = '5s';

create table if not exists draft_marks (
  id uuid primary key default gen_random_uuid(),
  draft_id uuid not null references drafts(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  post_id text not null,
  kind text not null,                      -- one of src/utils/markKinds.js; checked in the route, not here, so a new kind needs no migration
  start_at integer not null check (start_at >= 0),
  end_at integer not null check (end_at > start_at and end_at - start_at <= 1000),
  quote text not null,                     -- sealed (xenc1:...) when sealing is on; the text of the post at [start_at, end_at)
  note text not null default '',           -- sealed when not empty and sealing is on
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists draft_marks_draft_idx on draft_marks (draft_id);
```
- Limits (in the route): at most 100 marks per draft, a quote of 1 to 1000 characters, a note of at most 1000 characters, and a `post_id` of 1 to 200 characters that exists in the draft.
- Clearing a mark deletes its row. There is no "resolved" state: the edit that fixed the text is in the draft's history.

### 4.2 Anchoring (`src/utils/markAnchor.js`, the one function for server and browser)
`anchorMark(text, { start, end, quote })` returns `{ status, start, end }`:
- `ok`: `text.slice(start, end) === quote`.
- `moved`: the quote is found elsewhere in `text`. It takes the occurrence whose start is nearest the stored `start` (on a tie, the earlier one), with the new offsets.
- `stale`: the quote is not in the text. The stored offsets are returned unchanged.
- `marksOf(posts, marks)` adds `gone` when the mark's post no longer exists, plus `post_index` (1-based, in draft order).

Rules:
- The server stores the offsets that were sent and re-anchors on every read. It never rewrites offsets on its own.
- Offsets are UTF-16 code units of the stored post text, as JavaScript string indexes give them. `wordsOf` (3.3) gives the same units.
- A restore (History), a live update or an edit by Claude only changes what `anchorMark` answers. `moved` and `stale` marks stay until someone clears them.

## 5. REST API (new file `server/routes/marks.js`)
- All routes are owner only: another user's draft or an unknown id is 404. A view-as caller gets 403 before any query (`redactForViewAs(session, 'open')`).
- `ci: true` on every route, as for the draft edit routes.
- None of them changes `drafts.version`, makes a revision or reads `If-Match`.
- The flag is read inside the one draft statement (`flagJoin('marks')` and `flagValueSql('off')` from `server/admin/flag-sql.js`, joining `users u` on the owner). When the flag is off, every route except resolve answers `403 { error: 'Marks are not turned on for this account.', code: 'marks_off' }`.

| Route | Body | Answer | Errors |
|---|---|---|---|
| `GET /drafts/:id/marks` | none | `200 { draft_id, version, marks: [Mark], kinds }`, sorted by post order then `start`. `kinds` has one entry for each kind present: `{ <id>: { label, label_he, en, he } }` from `markKinds.js`, so an agent that reads only this route knows what each mark asks for. `ETag: "<version>.<first 16 hex of md5 of id:updated_at of every mark, by id>"`; `If-None-Match` with that tag gives `304` with no body. | 403 marks_off; 404; 409 locked (`code: 'locked'`, "This draft is locked. Marks work only on drafts that are not locked.") |
| `POST /drafts/:id/marks` | `{ post_id, start, end, quote, kind, note? }` | `201 { mark: Mark }` | 400 (shape, kind, lengths, kind `note` with an empty note: "A note mark needs a note.", a value that looks sealed: "This text cannot be saved", from `notSealedLooking`); 403; 404 draft or post (`POST_NOT_FOUND`); 409 locked; 409 published (`PUBLISHED_ERROR`); 409 "This draft has 100 marks. Clear some first." (`code: 'too_many'`); 409 "The post text changed. Save, then mark again." (`code: 'stale_text'`, when `anchorMark` against the stored text is `stale`) |
| `PATCH /drafts/:id/marks/:markId` | any of `{ kind, note }`, and `{ start, end, quote }` together | `200 { mark: Mark }`; sets `updated_at` | as POST (the note rule is checked on the row as it will be after the change); 404 "This mark was already cleared." |
| `POST /drafts/:id/marks/resolve` | `{ ids: [uuid] }`, 1 to 100 | `200 { cleared: [id], not_found: [id], open: <marks left> }`; idempotent; works with the flag off and on locked or published drafts; one statement (the owner check, the delete and the count of what is left) | 400; 404 draft |

`Mark` is `{ id, post_id, post_index, kind, quote, note, start, end, status, created_at, updated_at }`, with `status` one of `ok`, `moved`, `stale` or `gone`. `start` and `end` are the anchored offsets.

How POST works:
1. Validate the body, then `const sealer = await sealerFor(session)` before any transaction, as `server/routes/lock.js` does: on a cold instance the sealer runs its own queries, and inside the transaction the pool's only connection is taken.
2. Open a transaction and run one statement that locks only the draft row: `select d.id, d.title, d.posts, d.locked, d.is_published, (select <flagValueSql('off')> from users u <flagJoin('marks')> where u.id = d.user_id) as marks_flag from drafts d where d.id = $1 and d.user_id = $2 for update of d`. Then, after the lock is held, a second statement through `q` counts the marks: `select count(*)::int as mark_count from draft_marks where draft_id = $1`. It must be a separate statement: under Read Committed a subquery in the locking statement keeps the snapshot from before its lock wait, so two requests at 99 marks could both see 99. The flag is a scalar subquery, because Postgres refuses `for update` with an outer join at the same level, and `for update of d` does not lock the `users` or `feature_flags` row (`server/admin/flags.js` locks that row when a flag changes). `d.id` and `d.title` are selected because `openDraft` (`server/data-keys.js`) opens sealed title and post values by draft id; `count(*)::int` gives a number. The sealing-on route test covers this query followed by `openDraft` on a draft whose title and posts are sealed. This is the same row lock that `server/routes/lock.js` takes, so a lock and a mark write never interleave: either the mark is inserted before the lock deletes the marks, or the mark write sees `locked` and answers 409 (I4).
3. `openDraft(session, stored, q)` with the transaction's query runner `q`, and find the post. Every read inside the transaction uses `q`.
4. Run `anchorMark` with the offsets and quote that were sent: `ok` or `moved` stores the anchored offsets, `stale` answers 409. This is how an unsaved edit in another tab is caught.
5. Pick the id with `randomUUID()`.
6. With the sealer from step 1 (a key is present), seal the quote and the note. An empty note is stored as `''`. Plain text never reaches SQL when sealing is on.
7. Insert, then commit. Steps 2 to 7 are one transaction. `PATCH` gets its sealer first in the same way, then takes the same `for update of d` lock, with the same statement shape, in its own transaction, with `q` for every read, before it changes a mark.

Reads `readValues` the quote and the note. A value that does not open answers as the draft routes do (500 or 503).

Other places that change:
- `server/routes/drafts.js` `GET /drafts/:id`: the 200 answer for a draft that is not locked gets `has_marks` (a boolean) beside `draft`. It is one more column of the existing single statement, so the route still runs one statement: `case when version = $3::int then null else (select (<flagValueSql('off')> = 'on') and not drafts.locked and exists (select 1 from draft_marks m where m.draft_id = drafts.id) from users u <flagJoin('marks')> where u.id = drafts.user_id) end as has_marks`. A scalar subquery, not a join, because the statement names `id`, `title` and the dates without a table and `users` has columns of the same names. It is `null` when unchanged, like the other columns of `UNLESS_UNCHANGED`, so the 304 poll returns nothing new and still answers before it is read. Flag off, a locked draft or no marks gives `false`. The locked answer and the 304 do not change.
- `server/data-crypto.js`: `FIELDS` gets `markQuote` and `markNote`. The place is `{ userId, draftId: canonicalId(draftId), postId: <mark id>, field }`. The mark id is server-made and unique, so a sealed note moved to another mark does not open.
- `server/routes/lock.js`: inside the lock transaction, `delete from draft_marks where draft_id = $1` (a locked draft must hold no text the server can read). Unlock does nothing.
- `server/admin/delete-user.js`: add a `marks` count to the dry run. The rows go with the cascade. (done in Task 1)
- `server/encrypt-job.js`:
  - `draft_marks.quote` and `draft_marks.note` go to `SEALED_COLUMNS`, with the comment "sealed on write by server/routes/marks.js; the job does not seal old plain marks, which are short-lived".
  - `draft_marks.post_id` and `draft_marks.kind` go to `NOT_USER_TEXT`.
- `server/openapi.js` and `docs/agents/api.md`: the four routes, with the table of kinds and what each means. Agents that do not use MCP read and clear marks this way.
- `public/llms.txt`: two quickstart lines (read the marks of a draft, clear marks after an edit) and one Hebrew sentence beside the English one. Keep `tests/api/llms-txt.test.js` passing.

## 6. MCP: what every AI app sees and does (no new tool)
The owner, 2026-12-18: "It's important that the agents in all options like Grok bot and Claude and everyone will be able to see it while using an MCP, of course, not only from the UI." So the marks, with what each kind means and the note, reach every client in `tests/eval/discovery/clients.json` (Claude web, Claude Desktop, ChatGPT, Grok, Claude Code, Codex CLI, any other MCP client), in English and Hebrew, without a view:
- **As plain text:** the marks text (6.1) is its own text part of the `get_draft` result. This is the path for an app that shows no view or drops `structuredContent` and `_meta` (Grok showed a text block and an empty view, #352).
- **As JSON:** the same marks are in `structuredContent` and in the first text part (the JSON), for an app that reads only those.
- **By tool choice:** `get_draft`'s description names the marks, and the discovery corpus has the phrases in both languages (below).
- **Without MCP:** `GET /drafts/:id/marks` and the resolve route, in `docs/agents/api.md`, `/api/openapi.json` and `public/llms.txt` (section 5).

- **`get_draft`:**
  - `fetchOwnedDraft` also returns the `has_marks` of the `GET /drafts/:id` answer (section 5). Only when `has_marks` is true and the draft is not locked does the tool call `rest('GET', '/drafts/:id/marks')`, so a draft with no marks costs no more statements than today (`MCP get_draft: 2` in `tests/api/query-budget.test.js` is never raised). When the answer is 200 with at least one mark:
    - the JSON body (so `structuredContent` and the first text part) gets two top-level keys beside `draft`: `marks` (the route's array) and `mark_kinds` (the route's `kinds`: label and meaning, English and Hebrew, of each kind present);
    - the marks text goes on the Response with `withText` (`RESULT_TEXT`). `callTool` then adds it as one text part after the thread markdown and before the state line.
  - The marks text is never joined to the thread markdown part: the thread view reads the part that starts with "Thread" (`textThread` in `server/mcp/ui/client.js`), and a separate part leaves it alone.
  - On 403 (`marks_off`) or 409 (locked), which can still happen if the flag or the lock changes between the two calls, it adds nothing.
  - On any other failure of that call (a 500, a 404 because the draft was deleted between the calls) the result is still not an error, but it says so: one text part (`withText`) "The marks of this draft could not be read now: call get_draft again." / "לא ניתן היה לקרוא עכשיו את הסימונים של הטיוטה: לקרוא שוב את הטיוטה." (two lines, English then Hebrew) and the same text as the JSON key `marks_error`, with no `marks` key. A failed read must not look like a draft with no marks.
  - Its description becomes exactly: `Read one of your drafts by id: the text of every post and its marks. Use get_draft_outline to count posts and characters.` (then `CONTENT_NOTE`, as today). Its triggers become exactly `['open or show a thread, read marked words', 'לפתוח טיוטה, להציג שרשור, סימונים שסימנתי']`.
  - `TOOL_TABLE.get_draft.routes` gets `GET /drafts/:id/marks`.
- **`update_post` and `update_draft`:**
  - A new optional `resolve_marks` argument: `{ type: 'array', items: UUID, maxItems: 100, description: 'Ids of marks from get_draft that this edit fixes; they are cleared after the save.' }`.
  - After a successful write (status < 400), the tool calls `rest('POST', '/drafts/:id/marks/resolve', { ids })` and appends the resolve line. A failed write (412, 400 and so on) clears nothing.
  - `update_post` with `resolve_marks` and no `text` or `embeddedTweet` only clears the marks, for stale and gone marks and marks the AI app decides need no change. Its missing-argument error becomes "Give text, embeddedTweet, resolve_marks or a mix."
    - It sends no PATCH. It calls only the resolve route and returns `json({ cleared, not_found, open })` (the route's answer) with the resolve line (6.1) as its text part (`withText`).
    - That result has no `draft` key, so it has no view meta, no thread or changes text (`threadTexts` needs `_meta`) and no state line (`stateLine` gives null without a draft).
    - The edit tools' `resultMeta` (the `EDIT_TOOLS` loop in `server/mcp/tools.js`) reads `body.draft.title`, so it starts with `if (!body.draft) return undefined`.
    - `post_id` stays in `required` (no schema change, so `tests/api/mcp-schema.test.js` and the discovery score do not move: the scorer reads name, title and description only). The AI app gives the post id of the marks, but when only `resolve_marks` is given the value is not looked up or checked, so a mark whose post was removed (`gone`) clears too.
    - `update_draft` with only `id` and `resolve_marks` (no `title` or `posts`) behaves the same: no read, no PATCH, the same result.
  - `TOOL_TABLE` routes for both tools get `POST /drafts/:id/marks/resolve`. Their descriptions and triggers do not change.
- **Discovery** (`tests/eval/discovery/intents.json`, intent `edit_post`, each with `expect: ["get_draft"]`):
  - English: "Fix the words I marked in my thread", "Read my marks and notes on the launch thread and apply them", "Fix the marked words in my last thread", "Read the marks on my coffee thread".
  - Hebrew: "תתקן את מה שסימנתי בשרשור", "סימנתי כמה דברים בשרשור, תתקן את מה שסימנתי", "תעבור על הסימונים בשרשור ותתקן אותם", "תתקן את המילים שסימנתי בשרשור האחרון".
  - The design review ran the description, the triggers and these 8 phrases through the gate (`checkAgainst` of `tests/eval/discovery/score.mjs`, in memory, 2026-12-19): 0 failures, and `get_draft` ranks first for all 8 in both modes.
  - Use the texts exactly. The gate is tight: with the old description 6 of the 8 miss the top 3, and seven other wordings fell below a margin floor of `open_draft`, `list_drafts`, `delete_draft` or `edit_post` (a longer description lowers every `get_draft` score). The scorer reads a tool's name, title and description only, so the `resolve_marks` text does not move it. If the gate still fails, change a phrase, never a floor. The rest of the suite was not run with the new text.
- The server instructions are unchanged (1021 of 1024 bytes) and so is the state line.
- The skill (`server/mcp/skills.js`) gets a short "Marks" paragraph in English and Hebrew that says what the marks block below says.
- `docs/agents/mcp.md` and `docs/agents/mcp.he.md` get the marks flow and one example request. For Grok the example names the connector, because Grok calls a tool only then (#279).
- **The thread view does not show marks** (Claude web and ChatGPT draw it). The marks are for the AI app, which reads the text part in every client, view or not; the owner sees his marks in the web app, where he made them; and the view shows the thread as it will be posted. Marks in the view would need labels in two languages, new golden files and their own matrix rows: a later task if Shaked asks (section 12, R21). The view must still draw every post when the result carries the marks: one more case in `tests/e2e/mcp-grok-view.spec.ts` (the marks text part and the two JSON keys are in the result).
- `tests/api/mcp-coverage.test.js` excludes `POST /drafts/:id/marks` and `PATCH /drafts/:id/marks/:markId` with the reason "the user adds marks in the browser; an AI app fixes and clears them".

### 6.1 The marks text after `get_draft` (exact wording; `server/mcp/marks-text.js`)
```
Marks to fix: <n>. The user marked these words for you; a mark's note is the user's own request for that text. Fix all marks of a post in one update_post and list their ids in resolve_marks. A mark whose text changed: decide from its note, then clear it with resolve_marks.
סימונים לתיקון: <n>. המשתמש סימן את המילים האלה בשבילך; הערה בסימון היא בקשה של המשתמש עצמו לגבי הטקסט הזה. לתקן את כל הסימונים של פוסט בעדכון אחד ולשלוח את המזהים שלהם כדי לסגור אותם. סימון שהטקסט שלו השתנה: להחליט לפי ההערה ואז לסגור אותו.

What each mark means (מה כל סימון אומר):
- <EN meaning> <HE meaning>        (one line for each kind that is present; the EN meaning of a kind often starts with its label, so when it starts with "<UI label>: " the line is as shown, else "- <UI label>: <EN meaning> <HE meaning>")

1. Post <post_index>, <UI label> (<HE label>), mark <id>[, the text changed (הטקסט השתנה)][, its post was removed (הפוסט נמחק)]
   > <quote, each line prefixed with "> ">
   Note (הערה):                                 (these two lines only when there is a note)
   > <note, each line prefixed with "> ">
```
- The quote and the note are byte-identical, and both go in as quoted lines (`> `), never as raw markdown: the rule of `server/mcp/render/markdown.js` for user text, and how `thread-text.js` writes post text.
- The text is at most `MARKDOWN_LIMIT` characters, like every markdown part (#293). It shows the most marks that fit, in order, and then ends with "... <k> more marks: fix and clear these, then call get_draft again." / "... עוד <k> סימונים: לתקן ולסגור את אלה, ואז לקרוא שוב את הטיוטה." For one mark: "... 1 more mark: fix and clear these, then call get_draft again." / "... עוד סימון אחד: לתקן ולסגור את אלה, ואז לקרוא שוב את הטיוטה." The JSON keys always hold every mark.
- `CONTENT_NOTE` still applies to draft text; the note is the owner's own request for that span. Only the owner can write marks, so a share viewer cannot inject a note.
- Resolve line after an edit:
  - "Cleared <k> marks; <r> left on this draft." / "נסגרו <k> סימונים; נשארו <r> בטיוטה." With k = 1: "Cleared 1 mark; ..." / "נסגר סימון אחד; ...". With r = 1: "1 left on this draft." / "נשאר אחד בטיוטה." (the Hebrew uses the word אחד, never the digit 1).
  - Already cleared: "<m> were already cleared." / "<m> כבר נסגרו." With m = 1: "1 was already cleared." / "אחד כבר נסגר."
  - The write worked but resolve failed: "Saved, but the marks are still open: call update_post with only resolve_marks." / "נשמר, אבל הסימונים עדיין פתוחים: לסגור אותם שוב בלי לשנות טקסט."
- The Hebrew sentences name no tool, so there are no Latin words in the Hebrew part. Check them with `isCleanServerText` (`server/mcp/language.js`). It checks normalisation and invisible characters, not Latin letters, so the Task 3 tests also assert that the Hebrew lines contain no `[A-Za-z]` apart from the inserted ids and numbers.

### 6.2 Client matrix (`docs/architecture/client-matrix.md`)
New feature rows, in Features and in both language tables, all with Needs `none`:
- "Marks in get_draft results (draft-marks)", covering results (Task 3).
- "Clear marks with an edit (draft-marks)", covering tools and results (Task 3).
- "Mark counts in list_drafts (draft-marks)", covering results (Task 8; until then the cells say `no: comes in docs/plans/draft-marks.md Task 8`).

The cells of each row, the same in the `en` and `he` tables:

| Column | Cell | Why |
|---|---|---|
| Server | `built: tests/api/mcp-marks.test.js` | The test checks both languages. |
| claude_ai, claude_desktop, chatgpt, claude_code, codex, generic | `built: tests/api/mcp-marks.test.js` | Needs is `none`: a tool result reaches every MCP client. The test reads the result as a text-only client and as a JSON-only client (Task 3). It is not a claim that anyone watched these apps. |
| grok | `not checked` | Nobody has seen Grok read marks. It showed a text block and an empty view (#352) and calls a tool only when the connector is named (#279). |

- Add one bullet under "What the cells rest on" that says the same.
- Task 9's Handoff names one hand check for Shaked, as [manual-tests.md](../operations/manual-tests.md) does for the other Grok facts: in Grok, name the connector, say "fix what I marked in my draft", and see that the reply lists the marks with their notes and that the marks clear. When he reports it, a follow-up adds it to `observed` in `clients.json` and sets the Grok cells.
- Task issues carry: `Clients and languages: all / EN, HE; matrix rows: Marks in get_draft results, Clear marks with an edit, Mark counts in list_drafts`.

### 6.3 Capabilities (`docs/architecture/capabilities.md`)
| Capability | API | MCP | UI |
|---|---|---|---|
| Read marks | `GET /drafts/:id/marks` | `get_draft` | `/draft/:id` |
| Add or change a mark | `POST /drafts/:id/marks`, `PATCH /drafts/:id/marks/:markId` | `no: the user adds marks in the browser; an AI app fixes and clears them` | `/draft/:id` |
| Clear marks | `POST /drafts/:id/marks/resolve` | `update_post`, `update_draft` | `/draft/:id` |
| Mark counts in the draft list | `GET /drafts` | `list_drafts` | `/` |

Until the task that builds a surface has merged, its cell says `no: comes in docs/plans/draft-marks.md Task <n>`.

## 7. Encryption, privacy and other draft paths
- **Server-key sealing:** the quote and note are sealed exactly when post text is sealed (`sealerFor`). Old plain marks from before the cutover stay plain: the job does not touch them (section 12, R4).
- **Locked drafts:** no marks. POST and GET answer 409 and the UI hides mark mode. Locking deletes the draft's marks, because they would be the only text of a locked draft the server can read, and AI apps cannot read a locked draft anyway.
- **View-as:** 403 (it cannot open drafts). **Tenant:** 404.
- **Share links, export, duplicate, MCP thread view:** marks are never included or copied.
- **Publish:** existing marks stay readable and clearable; new marks are 409. **Delete draft or user:** cascade.
- **Revisions:** marks are not part of history. A restore only changes how they anchor.
- **Leak scan** (`tests/api/plaintext-leak-scan.test.js`): add a mark with a canary quote and note while sealing is on, and expect no plain copy in any table, answer, log line or query parameter.

## 8. Feature flag
`server/admin/flags.js` `FLAGS` gets, appended at the end (`tests/api/flag-conformance.test.js` reads `FLAGS[3]` by index):
`{ name: 'marks', chooser: 'admin', values: ['off', 'on'], meaning: 'Mark mode in the editor: tap words to mark what the AI should fix, in five colours, with an optional note; AI apps read the marks with get_draft and clear them. off hides it and the marks routes answer 403.' }`

- No seed row, so it reads as audience `admin` with `off`: nobody gets it until the admin sets the value to `on`.
- The admin flags page (`src/pages/admin/AdminFlagsPage.jsx`) gets a "Marks" section with Off and On, like Share views. The MCP tools `admin_list_flags` and `admin_set_flag` pick it up from `FLAGS`.
- Rollout, which is Shaked's step and is written in the Handoff of Task 9:
  1. On preview, as the admin: value `on`, audience `admin`.
  2. Shaked tries it (`try-preview`).
  3. Then audience `all` in production.
- Shaked can start early, once both Task 3 and Task 5 have merged: then he can mark and an AI app can fix. The Handoff of Task 5 gives steps 1 and 2 and the `try-preview` label only if Task 3 has merged; otherwise the later of Tasks 3 and 5 posts them.

## 9. Invariants (checked at every checkpoint)
- **I1** A mark write never changes `drafts.version`, `drafts.posts` or `drafts.title`, and never makes a revision.
- **I2** `GET /drafts/:id` and its 304 poll run the same number of statements; `tests/api/draft-poll.test.js` unchanged. The one draft statement only gains the `has_marks` column (section 5), which is `null` on the unchanged path.
- **I3** With sealing on, no plain quote or note is stored or sent to SQL.
- **I4** A locked draft has no marks.
- **I5** Flag off: no mark UI, and the marks routes other than resolve answer 403.
- **I6** Owner only: 404 for others, 403 for view-as.
- **I7** No new MCP tool. The server instructions are unchanged. The only tool description and triggers that change are `get_draft`'s, to the exact text in section 6.
- **I8** `anchorMark` is the only anchoring code. Offsets are UTF-16 units of the stored text.
- **I9** Every server-written text for AI apps is in English and Hebrew.
- **I10** UI follows `.claude/skills/ui-design.md`: tokens only, `src/ui` components, English copy within the limits, 44 px controls, `dir="auto"` on user text (the post text in mark mode follows the editor's own direction rule, 3.2).
- **I11** Every MCP client gets the marks without a view: a text part and the JSON keys of the `get_draft` result (section 6).

## 10. Tasks (one PR each)
Each PR adds `docs/changelogs/<UTC YYYYMMDD-HHMMSS>-<slug>.md`, with a picture line when it is visible. It also updates the feature doc `docs/features/draft-marks.md` (made in Task 1), runs `npm run docs:refresh` and `npm run precommit:checks`, and ticks its box in section 13.

Order: a task starts when the tasks it needs have merged. Shaked wants to use this soon, so the order gets a usable mark mode out first:

| Task | Needs | After it |
|---|---|---|
| 1 flag, table, kinds | none | nothing visible |
| 2 REST routes | 1 | agents can read and clear marks over REST |
| 4 mark mode screen | 1 | the read-only screen and the colours show (flag on) |
| 3 MCP | 2 | every AI app reads and clears marks |
| 5 tap to mark, dialog | 2, 4 | **Shaked can mark, and an AI app fixes** (once 3 has merged too; the later of 3 and 5 posts the try-preview handoff) |
| 6 marks list, word buttons | 5 | marks show in edit mode too |
| 7 mark selected text | 6 | character-precise marks from edit mode |
| 8 counts in the draft list | 2, 3 | the list shows which drafts have marks |
| 9 finish | all | rollout handoff |

Tasks 2 and 4 can run side by side, and so can 3 and 5: they share no source file. Two tasks side by side both edit section 13, the Deviations list and the feature doc: update the branch by merging `main` and keep both sides' lines.

### Task 1: flag, table and kinds (nothing visible)
- Files:
  - `db/migrations/026_draft_marks.sql`
  - `server/admin/flags.js` (the `marks` flag: append it at the end of `FLAGS`, because `tests/api/flag-conformance.test.js` reads `FLAGS[3]` by index)
  - `server/data-crypto.js` (`FIELDS` gets `markQuote` and `markNote`)
  - `server/encrypt-job.js` (column classes)
  - `src/pages/admin/AdminFlagsPage.jsx` (the Marks section)
  - `src/utils/markKinds.js` (the table of section 2; Tasks 2 and 4 both import it)
  - `docs/features/draft-marks.md` (new)
- Acceptance:
  - The migration applies twice cleanly.
  - `/api/auth/me` gives `flags.marks` `off` to everyone, and the admin too until set.
  - `otherColumns` lists no unclassified `draft_marks.*` column.
  - `seal` and `open` round-trip for the new fields, and a value sealed for one mark id does not open for another.
- Tests:
  - `tests/api/flag-audience.test.js` and `tests/api/admin-flags.test.js` (the new flag, its default, audiences);
  - `tests/api/flag-conformance.test.js` passes;
  - `tests/api/data-crypto.test.js` (the new fields, and the place binding);
  - `tests/api/encrypt-drafts.test.js` (the `otherColumns` cases): no `draft_marks.*` column in `unclassified`;
  - `tests/unit/AdminFlagsPage.test.jsx` (the section sets the value and the audience);
  - `tests/unit/markKinds.test.js` (new): 5 kinds, each with every text of section 2, and Hebrew texts with no Latin words.

### Task 2: REST routes, anchoring, lock cleanup (needs Task 1)
- Files:
  - `src/utils/markAnchor.js`
  - `server/routes/marks.js` and `server/router.js`
  - `server/routes/drafts.js` (`has_marks` in `GET /drafts/:id`, section 5)
  - `server/routes/lock.js` (delete marks on lock; the `marks` count of `server/admin/delete-user.js` was done in Task 1)
  - `server/openapi.js`, `docs/agents/api.md` and `public/llms.txt`
  - `docs/architecture/capabilities.md` (rows; the MCP cells say `no: comes in ... Task 3`, the UI cells `Task 5`, the counts row `Task 8`)
- Acceptance: everything in section 5, plus invariants I1 to I6 and I8.
- Tests:
  - `tests/unit/markAnchor.test.js`: ok, moved (nearest occurrence, tie), stale, gone, Hebrew with niqqud and emoji offsets.
  - `tests/api/marks.test.js`:
    - CRUD and validation, every 400, 403, 404 and 409 in the table;
    - `kinds` in the GET answer, only for the kinds present;
    - 100 marks then 409;
    - the ETag, 304, and a new tag after a draft edit;
    - flag off is 403 but resolve works;
    - locked is 409, published is 409;
    - a stale quote is 409 `stale_text`;
    - a write leaves `version` and the revision count unchanged;
    - `GET /drafts/:id` gives `has_marks` true with an open mark, and false with no marks, with the flag off and on a locked draft; the 304 answer is unchanged.
  - Sealing on: on a draft whose stored title and posts match `SEALED_RE`, mark `POST`, and `PATCH` with a new range, answer 201 and 200 with the anchored offsets (not 409 `stale_text`, not 500); the stored quote and note match `SEALED_RE` and read back plain.
  - Update these tests:
    - `tests/api/plaintext-leak-scan.test.js` (canary);
    - `tests/api/tenant-isolation.test.js` and `tests/api/view-as-private.test.js` (the new routes);
    - `tests/api/lock-draft.test.js` (marks are gone after a lock);
    - `tests/api/marks.test.js`, mark `POST`: record the statements with `setQueryImpl`, as `recordStatements()` in `tests/api/draft-poll.test.js` does, and expect the `… for update of d` statement before `select count(*)::int as mark_count from draft_marks …`, both between `BEGIN` and `COMMIT`;
    - `tests/api/marks.test.js` also runs a mark `POST` and a lock request at the same time, many rounds, and expects that the locked draft never holds a mark afterwards;
    - `tests/api/openapi.test.js` and `tests/api/llms-txt.test.js`;
    - `tests/api/surface-alignment.test.js`;
    - `tests/api/mcp-coverage.test.js` (POST and PATCH excluded with the section 6 reason; GET and resolve excluded "until docs/plans/draft-marks.md Task 3");
    - `tests/api/query-budget.test.js` (GET marks and resolve: the session check plus 1 statement each when nothing is sealed; the existing `GET /drafts/:id` and `MCP get_draft: 2` cases stay as they are);
    - `tests/api/draft-poll.test.js` passes unchanged (I2).

### Task 3: MCP reads and clears marks, for every client (needs Task 2)
- Files:
  - `server/mcp/tools.js` (`get_draft` with its new description and triggers, `update_post`, `update_draft`, `TOOL_TABLE` routes)
  - `server/mcp/marks-text.js` (new)
  - `server/mcp/skills.js`
  - `tests/eval/discovery/intents.json` (the 8 phrases of section 6)
  - `docs/architecture/client-matrix.md` (the rows and cells of 6.2) and `docs/architecture/capabilities.md` (MCP cells)
  - `docs/agents/mcp.md` and `docs/agents/mcp.he.md`
  - `tests/api/mcp-coverage.test.js` (drop the "until Task 3" exclusions)
- Acceptance:
  - `get_draft` shows the marks text in English and Hebrew, exactly as in 6.1, as its own text part, and the two JSON keys.
  - `get_draft` on a draft with no marks (`has_marks` false) makes no marks request.
  - `update_post` with `resolve_marks` saves, then clears, and the result has the resolve line. Alone, it only clears, as section 6 says. After a 412 nothing is cleared.
  - Flag off or a locked draft: no marks block and no JSON keys.
  - `tests/api/mcp-discovery.test.js` passes with the texts of section 6. Never refresh the baseline down.
- Tests:
  - `tests/api/mcp-marks.test.js` (new):
    - the cases above, Hebrew byte-identity of quote and note, `isCleanServerText` on server sentences, a stale and a gone mark;
    - the Hebrew lines of the marks text and of the resolve lines contain no `[A-Za-z]` apart from inserted ids and numbers;
    - clear only: `update_post` with `id`, `post_id` and only `resolve_marks` returns `{ cleared, not_found, open }`, its text parts are the JSON and the resolve line, with no `_meta` and no state line; it clears a `gone` mark, also with a `post_id` that is no longer in the draft; an id already cleared is in `not_found`;
    - the same with `update_draft` given only `id` and `resolve_marks`;
    - a text-only client: from the text parts alone (no `structuredContent`, no `_meta`) it finds every mark's id, post number, label, English and Hebrew meaning, quote and note;
    - a JSON-only client: the same from `structuredContent` alone (`marks` and `mark_kinds`);
    - a quote or note with a markdown link, a fence and a line that starts with "Thread" stays inside its quoted lines;
    - more marks than fit `MARKDOWN_LIMIT`: the text ends with the "more marks" line and the JSON has them all.
  - `tests/e2e/mcp-grok-view.spec.ts`: one more case, a result with the marks text part and the JSON keys still shows every post.
  - `tests/api/query-budget.test.js`: new cases "MCP get_draft on a draft with marks: 3" and "MCP update_post with resolve_marks: 3". The existing cases stay, `MCP get_draft: 2` included; never raise one.
  - `tests/api/client-matrix.test.js`, `tests/api/mcp-schema.test.js`, `tests/api/mcp-skills.test.js`, `tests/api/mcp-contract.test.js`, `tests/api/mcp-default-use.test.js`, `tests/api/mcp-language.test.js` and `tests/api/draft-contract.test.js` pass.

- Handoff: if Task 5 has merged, rollout steps 1 and 2 (section 8) and the `try-preview` label; otherwise Task 5 posts them.

### Task 4: mark mode screen (needs Task 1; no marks request yet, taps do nothing yet)
- Files:
  - `src/styles/tokens.css` (mark tokens, `--line-height-loose`)
  - `src/ui/SwatchPicker.jsx` and `.css` (new) and `src/ui/PageHeader.jsx` (the `below` prop), each with its row in `docs/architecture/ui-components.md`
  - `src/utils/markWords.js` and `src/utils/textDir.js` (`detectRTL` moved out of `src/components/PostBox.jsx`, which imports it)
  - `src/components/MarkView.jsx`, `MarkedText.jsx`, `MarkToolbar.jsx` and their CSS
  - `src/utils/useMarkMode.js`
  - `src/pages/DraftEditor.jsx`: the "Mark words" button beside the Lock button, `below={<MarkToolbar />}` in mark mode, and `MarkView` in place of the Lock row and `ThreadComposer`. Keep the change to a few lines (lint complexity limit).
- `MarkView` gets `marks` as a prop, an empty list in this task. Task 5 fills it.
- Acceptance:
  - "Mark words" and Done switch modes, the mode is remembered, and each mode shows its own screen (3.1, 3.2).
  - `MarkedText` draws given ranges with their colours and underline styles, and overlaps as in 3.2.
  - The toolbar sticks with the header at 390, 375 and 320 px with no sideways scroll. A swatch changes the hint line.
  - The button is hidden or disabled as in 3.1.
  - No textarea is in mark mode.
- Tests:
  - `tests/unit/contrast.test.js` (the pairs in section 2) and `tests/unit/design-tokens.test.js`.
  - `tests/unit/markWords.test.js`: the examples of 3.3, Hebrew with prefixes, mixed Hebrew and English, emoji, a link, a run of punctuation only, and offsets after an emoji.
  - `tests/unit/MarkedText.test.jsx` and `tests/unit/useMarkMode.test.js` (new).
  - Playwright `tests/e2e/draft-marks.spec.ts` (new):
    - in `beforeAll`, turn the flag on with `POST /api/admin/flags` as the admin session (`tests/e2e/header-left.spec.ts` shows how to get one); no other spec reads `marks`;
    - enter and leave mark mode; the header with the toolbar and the bottom bar are measured with `boundingBox` at 390 x 664;
    - a Hebrew post that starts with an English word has the same direction in both modes;
    - at 390 x 664, light and dark, plus one RTL screenshot.
  - Scenes in `tests/e2e/screens.spec.ts`; add the editor's mark mode to the UI audit if `ui-audit-cases.ts` asks.

### Task 5: tap to mark and the mark dialog (needs Tasks 2 and 4; the first task Shaked can use)
- Files:
  - `src/utils/api.js` (`marksApi`: `list(id, etag)`, `create`, `update`, `resolve`)
  - `src/utils/useMarks.js` (load, anchor with `anchorMark`, poll per 3.7, optimistic writes, the per-mark queue)
  - `src/utils/useDraftLive.js` (export `FAST_MS`, `SLOW_MS`, `SLOW_AFTER_MS` and `STOP_AFTER_MS`, which `useMarks` imports; no other change)
  - `src/utils/marksContext.js` (`MarksProvider` around the main panel in `DraftEditor`; it also carries the editor's flush)
  - `src/utils/markTap.js` (the reducer for the rules in 3.3)
  - `src/components/MarkView.jsx` (one click handler; the Note dialog opens at once; `ModeBody` of Task 4 is in this file and draws `MarkView`)
  - `src/components/MarkDialog.jsx` and its CSS (3.6, without the "Add word" buttons)
  - `docs/architecture/capabilities.md` (UI cells)
- Acceptance:
  - Every rule in 3.3, the optimistic writes with one queue per mark, and the failure toast.
  - The dialog as in 3.6: a note mark is created only by Save, Enter in the note saves, and Remove clears a saved mark.
  - A mark cleared elsewhere disappears within 4 s (3.7).
  - Flag off or a locked draft: nothing renders and no request is made.
- Tests:
  - `tests/unit/markTap.test.js`: each rule, growth before and after a mark and across a line break, no growth into another post or from a mark of another kind, a tap on a space.
  - `tests/unit/MarkDialog.test.jsx`: the focus rule for a new and an existing mark, the action order, "Write a note first", Enter saves, the 404 toast.
  - `tests/unit/useMarks.test.js`: the poll only with marks, the 304, a rollback on failure.
  - Playwright at 390 x 664 on a Hebrew draft:
    - tap a word, and the API shows 1 mark;
    - tap the next word, and the API shows the grown range and quote;
    - pick Note, tap a word: the dialog opens with focus in the note and the API still has no new mark; type, press Enter, and the API has the mark with the note; the same with Cancel leaves no mark;
    - tap the mark, Remove, and it is gone;
    - a server 500 (route stub) restores the screen and shows the toast;
    - one RTL screenshot of a Hebrew draft with 3 marks.
- Handoff: rollout steps 1 and 2 (section 8) and the `try-preview` label only if Task 3 has merged; otherwise the later of Tasks 3 and 5 posts them, so Shaked can try it on his phone. The same Handoff asks him for the phone checks of R16 and R19 that this task covers (long press, the keyboard with the note pop-up, Enter saves).

### Task 6: marks list under each post, and the word buttons (needs Task 5)
- Files:
  - `src/components/PostMarks.jsx` and its CSS
  - `src/components/PostBox.jsx` (renders `PostMarks` from the context) and `src/components/MarkView.jsx` (the same, plus the "Marks on removed posts" list)
  - `src/components/MarkDialog.jsx` ("Add word before" and "Add word after"; the dialog needs the post text for them, a new prop)
  - `src/utils/marksContext.js` or `src/components/MarkView.jsx`: since Task 5 the dialog's open state lives in `MarkView` (mark mode only); a `PostMarks` row in edit mode needs to open the same dialog, so the state moves up (for example into the marks context, with the dialog drawn once inside `MarksProvider`).
- Acceptance:
  - With the flag on, marks show under their posts in both modes, with the note line and "Text changed" for a stale mark.
  - A row opens the dialog: change the kind, write a note and Save; Remove clears the mark.
  - The word buttons grow the mark by one word and are disabled at the ends of the post.
- Tests:
  - `tests/unit/PostMarks.test.jsx` (new): the states, the accessible name, the removed-posts list.
  - `tests/unit/MarkDialog.test.jsx`: the word buttons.
  - Playwright: create a mark through the API, see the row in edit mode, edit the note, remove it; a row is at least 44 px high at 390 px.

### Task 7: mark selected text in edit mode (needs Task 6)
- Files: `src/components/PostBox.jsx` (the "Mark text" button, the `pointerdown` capture), `src/components/PostBox.css` (the toolbar wraps) and `src/utils/useMarks.js` (create after flush).
- Since Task 6 the one mark dialog is drawn by `MarksProvider`: the button opens it with `openNew({ post_id, start, end, quote, kind: 'note', note: '' })` of the marks context (`useMarksContext`), and Save goes through `MarkDialogHost` (`src/components/MarkDialog.jsx`), which calls `createNow`. The flush before the `POST` goes there or in `createNow`. Since Task 6 a 409 `stale_text` shows the server's words "The post text changed. Save, then mark again." (`failureOf` in `src/utils/useMarks.js`), but 3.4 wants "The post changed. Select the text again.": Task 7 maps that code to its own words before `failureOf`. `PostBox` already draws `PostMarks` after `LongPostNotice`, and `PostBox.css` has `.post-content > .post-marks` (its margin).
- Acceptance: per 3.4. With no selection the toast shows, and spaces are trimmed. A 409 `stale_text` gives the toast. No sideways scroll at 320 px with a post over the limit.
- Handoff: the `try-preview` label, and the last phone check of R19 (select text, tap "Mark text", on his phone).
- Tests:
  - `tests/unit/PostBox.mark.test.jsx` (new): the range comes from `pointerdown`, also when the selection is gone at click time.
  - Playwright: type text, select a range with `setSelectionRange`, tap "Mark text", and the dialog shows the quote with focus in the note; type a note, press Enter, and the API mark has exact character offsets. Run it on the WebKit project too if the repo has one, else write "not checked" in the PR.

### Task 8: mark counts in the draft list (REST, MCP and UI together; needs Tasks 2 and 3)
- Files:
  - the `GET /drafts` summary in `server/routes/drafts.js`: `mark_count`, a count subquery in the same statement, only when the flag is on;
  - `server/view-as-redact.js` (`mark_count` in `DRAFT_FIELDS`, as a count);
  - `server/mcp/render/markdown.js` (` · <n> marks to fix (<n> סימונים לתיקון)` after the row's state in `draftsTable`, so the count is in the text table that every client gets, in English and Hebrew);
  - `src/components/DraftList.jsx` (a `Badge` "<n> marks" on the row);
  - the capabilities row and the client-matrix row "Mark counts in list_drafts".
- Acceptance:
  - The statement count of `GET /drafts` is unchanged (query budget).
  - Rows with 0 marks show nothing.
  - View-as sees the count only.
- Tests:
  - `tests/api/drafts.test.js` (`mark_count`), `tests/api/query-budget.test.js`, `tests/api/view-as.test.js`.
  - The MCP list text in `tests/api/mcp-marks.test.js`: the row has both the English and the Hebrew part, the Hebrew part has no `[A-Za-z]`, and the JSON part has `mark_count`.
  - `tests/e2e/draft-list.spec.ts` (the badge).

### Task 9: finish
- Files: `docs/features/draft-marks.md` (final), `README.md` (features), `docs/architecture/capabilities.md` and `docs/architecture/client-matrix.md` (no `no: comes in` cells left), and this plan (mark it done: tick Task 9 in section 13 and set the Status in the header to done). `docs/plans/current.md` and `docs/plans/index.md` are stubs ("Moved to issue #154") that track no plans, so neither changes.
- Acceptance: grep shows no "comes in docs/plans/draft-marks.md" text outside this plan. The Handoff gives Shaked the rollout steps from section 8 and the Grok hand check from 6.2, and the `try-preview` label is set on the PR.
- Tests: the full unit and API suite, plus `npm run smoke` against `npm run dev:api`.

## 11. Plan checkpoints (the executor does this after every task, before it opens the PR)
1. Re-read this whole file, not from memory.
2. Tick the task in section 13 and write the PR number.
3. Compare the PR's file list with the task's Files. Any file added or missing, and any change to an endpoint, a text, a token value or a limit, goes as one line in "Deviations" below, with the reason. A deviation that changes section 3, 5, 6 or 9 waits for the validator (opus) before the PR is pushed.
4. Check invariants I1 to I11 one by one. For each, say in the PR body how it was checked: the test name, or "not affected".
5. Check that the next task's assumptions still hold (routes, names, files). If not, fix that task's text in this file in the same PR.
6. Confirm the capabilities and client-matrix cells match what is merged, with no `built` before it is built.
7. Write in the PR body: "Checkpoint: plan re-read, Task <n> ticked, <k> deviations, invariants checked."

Deviations:
- Design review (fable): the mode button is a text button "Mark words" beside the Lock button, not a header icon: the phone bottom bar has 35 px free at 390 px (measured) and can be hidden. No `mark` icon is added.
- Design review (fable): mark features are hidden on a published draft and on a cached copy with no session; the only disabled reason left is the conflict one ("Not available here" said nothing).
- Design review (fable): `MarkToolbar` sits inside the sticky header through a new `PageHeader` prop `below`: the header is 182 px high on a phone (measured), not `--header-h`, so a bar stuck at `--header-h` would cover the title. The text room is about 350 px, not 450.
- Design review (fable): the mark-mode text takes the editor's direction rule (`detectRTL`), not `dir="auto"`, so a Hebrew post that starts with an English word looks the same in both modes. Mark mode shows no images or embeds.
- Design review (fable): tap rules have no "active mark": a tap next to a mark of the selected colour grows it, and a tap on a space counts as the word before it. What a tap does can be read off the screen.
- Design review (fable): words are runs of non-space characters with edge punctuation trimmed, not `Intl.Segmenter` segments: `ה-AI` and a link stay one tap target, and the tests do not depend on the browser's ICU version.
- Design review (fable): a note mark and an edit-mode mark are created by Save, not before the dialog opens: no note mark is left without a note, and the dialog opens in the same tap, which a phone needs to show the keyboard. The routes refuse a `note` mark with an empty note.
- Design review (fable): the dialog is a bottom sheet on phones, so its order is quote, note, colours, word buttons. The note is a one-line `Input` in a form (Enter on the phone keyboard saves; `src/ui` has no textarea). Focus goes to the note only for a new note mark. `actions` order is Remove mark, Cancel, Save, and the button always says "Remove mark" (the 4-word label broke the copy limit).
- Design review (fable): edit mode gets a text button "Mark text" that is always enabled and reads the selection on `pointerdown`; with no selection a toast says so. Selection tracking was dropped: a wrong disabled state on one phone browser would block the feature. The post toolbar wraps (measured 23 px over at 320 px).
- Design review (fable): a swatch is a sample of marked text ("Aa" with the kind's underline), so colour is not the only signal in the picker. `PostMarks` has its own rows (a `List` row cannot be a button), uses the Short label, and lists marks of removed posts. Overlapping marks have a drawing rule.
- Design review (fable): the light mark backgrounds are one step stronger, to look like a marker on a phone. 30 contrast pairs are named (the count check goes from 51 to 81), and all pass with the test's formula in both themes and skins.
- Design review (fable): tasks reordered so a usable mark mode ships sooner. The kinds file and the feature doc move to Task 1, the mark mode screen (Task 4) can run beside the REST task, tap-to-mark with the dialog (Task 5) is the first usable PR and has the try-preview handoff, and the marks list (Task 6) follows. Old 4, 5a, 5b, 6, 7, 8 are now 4 to 9.
- Design review (fable): owner's requirement of 2026-12-18, every AI app sees the marks through MCP. Section 6 now says so: the marks text is its own text part (`withText`), the marks and the meaning of their kinds are also JSON keys, the quote and the note are quoted lines, and the text is capped at `MARKDOWN_LIMIT`. Invariant I11 is new.
- Design review (fable): `get_draft`'s description and triggers change (I7 allowed no change). Without it 6 of the 8 new request phrases miss the top 3 of the discovery gate. The exact texts and the 8 phrases (intent `edit_post`) passed the gate in memory with 0 failures.
- Design review (fable): the MCP thread view still shows no marks, on purpose (the AI app reads them as text; the owner sees them in the web app). One view test proves that a result with marks still draws every post.
- Design review (fable): the client matrix has three rows with every cell written out. The Grok cells are `not checked` until Shaked's hand check, which the Task 9 Handoff names.
- Design review (fable): agents without MCP: `GET /drafts/:id/marks` answers `kinds` (label and meaning of each kind present), and `docs/agents/api.md` and `public/llms.txt` always get the marks routes.
- Validator review (Codex finding on PR #993): mark `POST` and `PATCH` take the draft row lock (`for update`) in one transaction, as `server/routes/lock.js` does, so a mark cannot land on a draft that a lock request has just emptied (I4). Task 2 adds a concurrent mark-and-lock test.
- Validator review: `get_draft` must stay at 2 statements (`tests/api/query-budget.test.js`). `GET /drafts/:id` gets a flag-gated `has_marks` column in its one statement (Task 2), and `get_draft` calls the marks route only when `has_marks` is true and the draft is not locked. I2 now says "the same number of statements". Task 3 adds the budget cases "MCP get_draft on a draft with marks: 3" and "MCP update_post with resolve_marks: 3"; resolve is one statement.
- Validator review: the clear-only path of `update_post` and `update_draft` returns the resolve answer with the resolve line, no view meta and no state line; the edit tools' `resultMeta` returns undefined without `body.draft`; `post_id` stays required but is not checked then. Task 3 tests it, with a `gone` mark.
- Validator review: rollout steps 1 and 2 and `try-preview` come in the Task 5 Handoff only if Task 3 has merged; otherwise the later of Tasks 3 and 5 posts them (section 8, the order table, Tasks 3 and 5).
- Validator review: the `list_drafts` row text is bilingual, ` · <n> marks to fix (<n> סימונים לתיקון)`, tested in both languages (Task 8).
- Validator review: `isCleanServerText` does not check Latin letters, so Task 3 also asserts no `[A-Za-z]` in the Hebrew lines; the Hebrew resolve-failure line now says what to do (6.1).
- Validator review: Task 1 names `tests/api/encrypt-drafts.test.js` (no unclassified `draft_marks.*` column) and appends the flag at the end of `FLAGS` (`flag-conformance.test.js` uses `FLAGS[3]`).
- Validator review: Task 9 no longer edits `docs/plans/index.md` (a stub, as is `docs/plans/current.md`); the plan is marked done in its own header and section 13.
- Validator review: the `useDraftLive` poll constants are not exported today; Task 5 exports them and lists `src/utils/useDraftLive.js` in its Files.
- Codex finding on PR #993 (second): mark `POST` and `PATCH` get the sealer with `sealerFor(session)` before the transaction and pass the transaction's `q` to `openDraft` and every read inside it, as `server/routes/lock.js` does; otherwise a cold instance waits for the pool's only connection and the write times out.
- Validator review: the locking statement of mark `POST` and `PATCH` is written out: the flag is a scalar subquery and the lock is `for update of d`, because `for update` fails with the outer join of `flagJoin`; the count moved to its own statement later (Codex, fourth).
- Codex finding on PR #993 (third): the locking statement selects `d.id` and `d.title`, which `openDraft` needs to open a sealed draft; the sealing-on test runs this exact sequence.
- Codex finding on PR #993 (fourth): the mark count is its own statement after the row lock, not a subquery of the locking statement, so concurrent `POST`s cannot both pass the 100-mark limit. The PGlite test wrapper runs transactions one at a time, so the race itself is not checkable in the unit suite; Task 2 tests the order of statements (the `for update of d` statement, then the count) with a spy on the SQL, as `tests/api/draft-poll.test.js` does.
- Task 1: `server/admin/delete-user.js` (the `marks` count in the dry run) moved from Task 2 to Task 1, with `tests/api/admin-schema.test.js` (`draft_marks` in the list of tables with a path to users) and `tests/api/admin-delete.test.js`: `admin-schema.test.js` fails for any new table that reaches users until the A9 delete counts cover it. Task 2's file list and tests are updated.
- Task 1: also changed, outside its Files list, to keep tests and docs true: `tests/api/auth.test.js` and `tests/api/flag-audience.test.js` (the flags answer has the sixth key `marks`), `tests/api/oauth-migration.test.js` (the migration list), `server/openapi.js` (one word: the `flags` description names `marks`), and the flag lists in `docs/agents/api.md`, `docs/operations/admin.md` and `docs/features/platform-and-auth.md`. New test files: `tests/api/draft-marks-schema.test.js` (migration twice, range checks, cascade) and `tests/unit/markKinds.test.js`.
- Task 1: the Marks section has its own one-sentence description (ui-design copy limit), not the flag's meaning.
- Task 1: the changelog entry carries `Screenshot: img/20261219-001432-marks-flag-table-kinds.png`, an element shot of the Marks section at 390 px and scale 2, instead of `Screens: /admin/flags`: the CI picture of the whole page was 219,747 bytes, over the 200,000-byte limit, and the limit stays. The shot came from this branch's own build.
- Task 2: `PATCH /drafts/:id/marks/:markId` takes the same locking statement as `POST` (`for update of d`, `sealerFor` first, `q` for every read) but runs no count: the limit of 100 is for new marks, and the table's "as POST" for `too_many` would stop a draft with 100 marks from changing one. Tested: a mark of a full draft can still be changed.
- Task 2: details the plan left open, chosen small. A body field that is not part of the route is ignored. The note rule counts a note of spaces only as empty. `start` is at most 2,000,000,000 (the column is an integer). `quote` is 1 to 1000 UTF-16 units and `end - start` is at most 1000, both checked before the draft is read. Checks run in this order: 404 draft (another user's too), 403 `marks_off`, 409 `locked`, 409 published, then (POST) 409 `too_many`, 404 post, 409 `stale_text`. `GET` answers 403 before 409 `locked`. A mark that is gone has `post_index: null`.
- Task 2: `marksOf(posts, marks)` takes marks with `start` and `end` (the API shape, so the browser uses it too), sorts them (post order, gone last, then start) and returns new objects; the routes map table rows to that shape. A `POST` or `PATCH` that stores a mark answers `status: ok` for it, because the stored offsets are the anchored ones. The tag of `GET marks` hashes `id:updated_at` of the marks sorted by id, with `updated_at` as the database writes it (microseconds), joined by newlines.
- Task 2: `GET /drafts/:id/marks` is one statement (the draft, the flag and the marks as `jsonb_agg`), so its budget is the session check plus 1 (`tests/api/query-budget.test.js`, a new case, not a raise). `resolve` is one statement too (a data-modifying CTE; `open` is the count before the delete minus the rows deleted).
- Task 2: files outside the Task 2 list, to keep tests and docs true: `docs/features/draft-marks.md` (section 10 asks every task for it), `tests/api/view-as-private.test.js` (the marks paths), `tests/api/query-budget.test.js`, `tests/api/llms-txt.test.js` and `tests/api/lock-draft.test.js`. The concurrent mark-and-lock test needs the lock-draft helper (`tests/api/helpers/lock-draft.js`, unchanged), so `tests/api/marks.test.js` uses its setup. The two orders of the race come from waits before one request (PGlite runs transactions one at a time, so the race is about which transaction starts first); the test asserts both a 201 and a 409 were seen.
- Task 2: the client matrix has no new row in this task. Task 2 changes no MCP result: `get_draft` still returns only `owned.draft`, so `has_marks` does not reach a tool result before Task 3. The REST texts for agents (`kinds`, `docs/agents/api.md`, `public/llms.txt`) are in English and Hebrew; the three rows of 6.2 stay with Tasks 3 and 8, as the plan says. The capabilities rows are added (MCP and UI cells say `no: comes in ... Task <n>`).
- Task 2: the changelog entry has no picture: it says `Screenshot: not needed, <reason>`, because `scripts/changelog-check.mjs` counts `server/routes/` and `src/` as visible files and refuses an entry with no such line.
- Task 3: files outside the Task 3 list, to keep tests and docs true: `tests/api/post-embed.test.js` (the `update_post` missing-argument error is now the text of section 6, "Give text, embeddedTweet, resolve_marks or a mix."; the REST route keeps "Give text, embeddedTweet or both"), `public/llms.txt` and `docs/agents/api.md` (one sentence each that says MCP reads and clears marks too, in English and Hebrew in `llms.txt`), `docs/features/draft-marks.md` (an MCP bullet) and `tests/eval/discovery/baseline.json` (see the next line). `tests/api/query-budget.test.js` and `tests/api/mcp-coverage.test.js` are in the Task 3 list.
- Task 3: `tests/eval/discovery/baseline.json` was re-recorded with `score.mjs --record` after the 8 phrases joined the corpus. Nothing went down: the `edit_post` floors rose (English top-1/top-3 from 2/6 to 6/10, Hebrew from 2/5 to 6/9, total 8 to 12; the 8 phrases all rank `get_draft` first in both modes, as the design review measured), a few margins rose, and the `reason` text of 4 known failures shows a new rank. Without the re-record the new phrases had no floor.
- Task 3: the skill (`server/mcp/skills.js`) was 8,149 of the 8,191 bytes `tests/api/draft-contract.test.js` allows, so the Marks paragraph (English and Hebrew, about 560 bytes) needed room and the limit stays. Trimmed, with no rule changed: the Hebrew-display sentence of "Hebrew and RTL", "Lists and bullets are normal markdown" (R4), "To count posts or characters, use get_draft_outline, not get_draft" (workflow 3, which workflow 2 says too), "a stale version is the Stale version line below", the last sentence of R3 (the "After the edit" rule says it), "Never answer only "I cannot"" and image item 6 (the Safety section has the content note), "This matches how X counts Hebrew", and the lead-in of the sample answer. The skill is 8,142 bytes. `resolve_marks` is written without backticks there because `tests/api/mcp-skills.test.js` reads every backticked name as a tool.
- Task 3: details the plan left open, chosen small. `resolve_marks` is checked before anything is written: 1 to 100 ids that are UUIDs, else 400 "resolve_marks must be 1 to 100 mark ids from get_draft." (the resolve route would refuse the whole list for one bad id, after the write); an empty list counts as not given, so alone it gives the missing-argument error. `update_draft` clears only when it has no `title` and no `posts`. The marks text shows what the shown marks mean (the kinds of the marks that fit), counts all marks in its first line, writes "Post -" for a mark whose post was removed (it has no number), splits a quote or note at `\r\n`, `\r` and `\n` (a lone `\r` is a line end in markdown, so a quote could otherwise leave its quote mark). An edit result shows the resolve answer only as the resolve line (no JSON key): the numbers are in that line. `callTool` now sets `_meta` only when `resultMeta` returns something, so the clear-only result has no `_meta` key at all.
- Task 3: `tests/e2e/mcp-grok-view.spec.ts` has the new case (the marks text part and the two JSON keys, with and without `structuredContent`), but it was not run: Chrome crashes in this sandbox (the two cases that were already in the file fail the same way here). `npx playwright test --project=chromium mcp-grok-view` in CI is the check. The same logic is covered without a browser by `tests/api/mcp-marks.test.js` (`textThread` finds the thread with the marks part present).
- Task 3: no handoff and no `try-preview` label from this task: Task 5 has not merged, so its Handoff will post rollout steps 1 and 2 (section 8, the order table).
- Task 3: validator review of PR #998, three changes to section 6 (approved by the validator): (1) a line of "What each mark means" drops the `<UI label>: ` prefix when the English meaning already starts with it, so it no longer reads "Fix the Hebrew: Fix the Hebrew: ..."; (2) counts have singular forms, in English ("1 mark", "1 was already cleared", "1 more mark") and in Hebrew with the word אחד, never the digit (the "Cleared 1 marks" wording is gone); (3) a marks read that fails with anything but 403 or 409 gives a text part and the JSON key `marks_error` instead of looking like a draft with no marks. Section 6.1 and the `get_draft` bullets say so; `tests/api/mcp-marks.test.js` covers each, in both languages.
- Task 4: files outside the Task 4 list, to keep tests and docs true: `tests/unit/MarkToolbar.test.jsx` (the toolbar, `SwatchPicker` and `MarkWordsButton`), `tests/unit/DraftEditor.markMode.test.jsx` (the button, the switch, read only, what hides it) and `docs/features/draft-marks.md`. `tests/e2e/screens.spec.ts` gets its scenes before the "Over the limit" draft, because that step already fails on main (a 300-character post is refused with 400), so the scenes after it never run; that failure is not fixed here.
- Task 4: the button, the switch and `MarkToolbar` are shaped to keep `DraftEditorBody` at the lint limit (complexity 20, it was at 20): `MarkToolbar` takes what `useMarkMode` answers and draws nothing outside mark mode, and `ModeBody` (in `MarkView.jsx`) draws `MarkView` in mark mode, or the Lock row with `MarkWordsButton` beside the Lock button, then the composer. `MarkWordsButton` is exported from `MarkToolbar.jsx`. `DraftEditor` itself gains one hook call, `below`, `ModeBody` and `titleOff`.
- Task 4: `useMarkMode` also owns the chosen colour (`kind`, `xt-mark-kind`) and `marksAvailable`. A conflict that opens puts the screen back in edit mode and rewrites no stored value; when it closes, mark mode does not come back by itself. A draft that opens in the stored mark mode skips the entering save: nothing is pending right after the load. A cached copy (`fromCache`) never has mark features, with or without a session: it may hold edits that were never saved, and the entering save could not send them. This narrows 3.1 (a cached copy opened with no session) to every cached copy.
- Task 4: `markWords.js` also exports `tokensOf(text)` (words and runs of white space, each with its extent and the offsets of its word), which `MarkedText` needs to draw the punctuation at a word's edge and the spaces as tap targets; `wordsOf` is built on it.
- Task 4: `MarkView` takes `marks` as already anchored ranges `[{ id, post_id, kind, start, end }]` (Task 5 maps `marksOf` answers with status `ok` or `moved` to them). `MarkedText` draws a range cut to the text and ignores an empty one, an unknown kind or non-whole offsets; two marks that start at the same place show the later one in the list.
- Task 4: the title field is disabled in mark mode ("read-only"), and the cards keep the page gutter on phones (the editor panel is full width there). The banner "Images upload automatically. Changes save as you type." is hidden in mark mode (a condition written as `[a, b].every(Boolean)`, so `DraftEditorBody` gains no branch).
- Task 4: the changelog entry carries `Screenshot: img/<name>.png` (390 x 664 at scale 2, taken with Playwright against this branch's build, `marks` on for the dev admin) instead of `Screens: /draft/...`: the CI picture job takes a route with no session state, and mark mode needs a draft, the flag on (off by default) and the stored mode.
- Task 4: `tests/e2e/draft-marks.spec.ts` signs in with the admin cookie session (every dev admin is one account, and a token per run reaches its 20-token limit) and puts the flag back to `off` in `afterAll`. WebKit: the Playwright config has no WebKit project, so R16 (no native selection or callout on a long press in iOS Safari) is not checked here; it is left to Shaked's try after Task 5.
- Task 5: files outside the Task 5 list, to keep tests and docs true: `src/components/MarkedText.css` (`cursor: pointer` on the word spans, kept for iOS Safari, which may not fire a click on plain text for a delegated handler; not checked on WebKit), `tests/unit/MarkedText.test.jsx` (`MarkView` reads the marks from the context), `tests/unit/DraftEditor.markMode.test.jsx` (its api mock gets `marksApi`; new checks that no marks request is made where mark features are not available and that the marks load and draw where they are), `tests/e2e/draft-marks.spec.ts` and `docs/features/draft-marks.md`.
- Task 5: `tests/e2e/draft-marks.spec.ts` described Task 4's state ("no marks request", "a tap does nothing yet"). Task 5 loads the marks and makes taps mark words, so the first test now checks that entering and leaving mark mode only reads marks (no write), the tap test keeps its style checks under a new name, and the flag-off test still checks that no marks request is made. The Task 5 cases run on their own Hebrew draft with touch taps (`hasTouch`); their writes go out with the app origin, as `tests/e2e/app-bar.spec.ts` does, because the local preview's origin (:4173) is refused by the server's Origin check (one origin in production).
- Task 5: `MarkView` takes the marks from the marks context (`useMarksContext`) instead of a `marks` prop, and draws and taps only `ok` and `moved` marks. The dialog's open state lives in `MarkView`; Task 6 moves it where `PostMarks` can open it too (Task 6 text updated).
- Task 5: details the plan left open, chosen small. A grow that would pass 1000 characters (the route limit) makes a new mark instead. A tap beside a mark of the chosen kind grows it even when a mark of another kind is drawn over the neighbour word. A failed write also reads the marks again. A 404 on a change says "This mark was already cleared." and drops the mark; a 404 on a new mark (its post or draft is gone) says "Mark not saved. Check your connection."; the 409 `too_many` shows the server's words. The note is saved trimmed, so a note of spaces counts as empty ("Write a note first"). `MarksProvider` is also off for a view-as session (the routes answer 403 there). The poll counts a change it reads as activity, as `useDraftLive` does, and drops an answer that crossed a write.
- Task 5: the changelog entry has two pictures, both 390 x 664 at scale 2 from this branch's build: the `Screenshot:` line shows marks in three colours, and a second image under Technical details shows the note pop-up. The bottom sheet covers the posts (also at 390 x 844, tried), so one picture cannot show both, and `scripts/changelog-check.mjs` reads one `Screenshot:` line.
- Task 5: the validator found two races in `src/utils/useMarks.js`, both fixed with a test: the first marks load dropped a mark tapped before it answered (the load now keeps the screen's list when a write started since), and `createNow` could show a mark twice when a poll had already brought it. The locked-draft Acceptance item got an editor test (`tests/unit/DraftEditor.markMode.test.jsx`); that view-as makes no marks request holds by construction (`MarksProvider` gets `!viewAs`) and is not tested.
- Task 5: the e2e spec ran locally on Chromium 1243 (`PLAYWRIGHT_BROWSERS_PATH` pointed at symlinks named for build 1255; nothing installed). WebKit is still not checked; the phone checks of R16 and R19 (long press, the keyboard with the note pop-up, Enter saves) are for Shaked's try, which this task's Handoff asks for. Task 3 has merged, so this task's Handoff gives rollout steps 1 and 2 and the `try-preview` label.
- Task 6: files outside the Task 6 list, to keep tests and docs true: `src/utils/useMarks.js` (`createNow(spec, { cancelled })`, a range change from the dialog shown once the server has it, a failed write counts as "creating" only for a mark with an optimistic id, and the 403/409 words below), `src/components/PostBox.css` (one rule: the margin of the marks list in the post), `docs/architecture/capabilities.md` (the UI note of "Read marks"), `docs/features/draft-marks.md`, `tests/unit/useMarks.test.js`, `tests/unit/DraftEditor.markMode.test.jsx` and `tests/e2e/draft-marks.spec.ts`.
- Task 6: the dialog moved out of `MarkView`: `MarkDialogHost` (in `src/components/MarkDialog.jsx`, so `marksContext.js` imports it and no import cycle forms) is drawn once by `MarksProvider`, which keeps the open state and gives the context `openMark(id)` and `openNew(spec)`. It is not drawn while marks are not available. The "Marks on removed posts" list is drawn by `MarkView` in mark mode and by `ModeBody` (same file) after the composer in edit mode; its heading is an `h2`.
- Task 6: the three gaps the Task 5 validator found, fixed here because the dialog is now shared: (1) a mark a poll drops while its dialog is open keeps the dialog and the typed note (the dialog holds the mark as it was when opened); its Save then answers as the plan says for a 404 ("This mark was already cleared.", the dialog closes). Before, the rollback read a mark missing from the list as a new one and said "Check your connection."; it now goes by the optimistic id. (2) Cancel while the `POST` of a new note is on the way: when it answers, the new mark is cleared at once with the resolve route, not shown and with no toast, so Cancel leaves no mark (3.6). (3) A 403 or 409 from the marks routes with a code (`marks_off`, `locked`, `stale_text`, `too_many`) shows the server's words instead of "Mark not saved. Check your connection." (3.3 named only that toast and the 100-marks words). A published draft answers 409 with no code, so it still says "Check your connection." Change to section 3, accepted by the validator.
- Task 6: details of 3.6 the plan left open, chosen small. The word buttons show only while the mark is found in its post's text: a stale mark or one whose post was removed has none (hidden, as a control that can never apply there). A mark that starts or ends inside a word (edit mode) first takes the rest of that word. A grow past 1000 characters is disabled with the reason "At the length limit" (new text, accepted by the validator and added to 3.6). A new range is sent as `start`, `end` and `quote` together in the dialog's `PATCH`, after the editor's flush (the server checks the quote against the saved text), and the screen takes the range from the server's answer. A Save with no change closes the dialog without a request, as in Task 5.
- Task 6: `PostMarks` rows also set `aria-haspopup="dialog"` (ui-design) and `aria-describedby` on the "Text changed" badge and the note, so a screen reader hears them. The name is "<Short>, <UI label>: <quote>" (validator ruling, 3.5 updated): "<UI label>: <quote>" broke WCAG 2.5.3 (label in name) for "My voice", whose short label is not part of "Rephrase like me". `tests/unit/PostMarks.test.jsx` checks that every row's name starts with the short label it shows.
- Task 6: validator review of the first head (f6dc583), fixed with a test each: the word buttons' range counts only after a button was pressed, and only while the mark is where it was then (a live update that moved the mark made the dialog show and send the old offsets); a Save, Remove or create that answers after its dialog was closed no longer closes the next dialog (`open.current` guard, and the host is keyed per opening); the dialog state is cleared when marks stop being available, so it does not come back with them; a new note cancelled during its Save is also dropped from the screen after the resolve (a poll between the `POST` and the resolve could show it); the rows' `border` uses `none`, not a space token (no zero-width border token exists).
- Task 6: the changelog entry carries `Screenshot: img/<name>.png` (390 x 664 at scale 2 from this branch's build, taken by `tests/e2e/draft-marks.spec.ts` with `marks` on for the dev admin), and a second picture of the dialog with the word buttons under Technical details, for the reason of Tasks 4 and 5 (the CI picture job opens a route with no draft, flag or stored mode).
- Task 6: the e2e spec ran locally, 25 of 25, on Chromium 1243 (`PLAYWRIGHT_BROWSERS_PATH` pointed at symlinks named for build 1255, as in Task 5; nothing installed). WebKit is still not checked.
- Task 7: files outside the Task 7 list, to keep tests and docs true: `src/utils/marksContext.js` (two lines: the context answers `enabled`, so `PostBox` shows "Mark text" only while mark features are available, and `MarksProvider` passes its `flush` to `useMarks`, so `createNow` can wait for it), `tests/unit/PostBox.mark.test.jsx` (new, named in the task), `tests/unit/useMarks.test.js` (`createNow` waits for the flush; Cancel during the flush; the `stale_text` words), `tests/unit/MarkDialog.test.jsx`, `tests/e2e/draft-marks.spec.ts` and `docs/features/draft-marks.md`. In `tests/unit/MarkDialog.test.jsx` the case "Cancel while a new note is being saved" now lets the flush answer (one `act` tick) before it presses Cancel, and checks that the `POST` went out: `createNow` waits for the editor's save before its `POST`, so without the tick Cancel came before the `POST` and the test lost its scenario. Its assertions are unchanged (validator: not weakened). For the same reason the two Task 6 cases of `tests/unit/useMarks.test.js` that cancel while the `POST` is on the way read as cancelled once the `POST` has gone out (`afterPost`), not from the start (`() => true` now means Cancel during the flush, which sends no `POST`); their assertions are unchanged.
- Task 7: `createNow` (`src/utils/useMarks.js`) waits for the editor's `flush` before every `POST` it sends, the note marks of mark mode too (nothing is pending there, so it is a check with no request). The flush's answer is not read, as for the dialog's range `PATCH` in Task 6: an edit that was not saved shows in the `POST`'s answer (offline: "Mark not saved. Check your connection."; text the server does not hold: the `stale_text` words below). Cancel during the flush sends no `POST` and clears nothing (3.4, "Cancel: nothing is saved"; validator review of 3c4116f): `createNow` checks `cancelled()` after the flush. Cancel while the `POST` is on the way still clears the new mark at once, as in Task 6.
- Task 7, changes section 3 (for the validator): (1) `createNow` maps a 409 `stale_text` to "The post changed. Select the text again." before `failureOf` for every new mark it makes, so a note mark made in mark mode (3.3 rule 3) gets these words too: `createNow` cannot tell where the spec came from, and the `openNew` spec is fixed by the task text. Mark-mode taps (`create`) and every `PATCH` keep the server's words "The post text changed. Save, then mark again." (Task 6). (2) The selection is also read on `keydown` inside the button's span (`onKeyDownCapture`), not only on `pointerdown`: a keyboard press has no `pointerdown`, so without it "Mark text" always said "Select text in the post first." from the keyboard (WCAG 2.1.1). The click uses the stored range, and uses it once. Only a click with no press recorded before it (assistive technology that clicks directly, such as a screen reader's browse mode, which sends neither `pointerdown` nor `keydown` to the page) reads the selection at click time; without that it always said "Select text in the post first." there (validator review of 3c4116f). Both changes approved by the validator. 3.4 is otherwise as written.
- Task 7: details the plan left open, chosen small. "Trim spaces" trims all white space (`\s`, line breaks too). The toast "Select text in the post first." is neutral, not danger. "Mark text" sits last in the toolbar's buttons, after "Embed tweet", inside a `span` that reads the selection, with `haspopup="dialog"`. Not handled, left as it is: a post whose stored text holds a carriage return (`\r`, possible from an API write, never from the editor) has textarea offsets that differ from the text's, so the dialog may quote other characters (the quote shows before Save; not checked).
- Task 7, new text in 3.4 (approved by the validator in the review of 3c4116f): a selection longer than 1000 characters (the route limit, after the trim) shows the neutral toast "Select at most 1000 characters." and opens no dialog. Before, the dialog opened, Save got the route's 400 and said "Mark not saved. Check your connection.", and the dialog stayed open.
- Task 7: the e2e spec ran locally, 30 of 30, on Chromium (`PLAYWRIGHT_BROWSERS_PATH` as in Tasks 5 and 6; nothing installed), and `editor-posts.spec.ts` with the UI audit, 117 of 117. After the review fixes, 30 of 30 three times in a row; before that, the Task 6 case "the dialog's word buttons grow a mark" failed in 2 of 5 runs at its 44 px check (43.99994 px, measured while the bottom sheet slides in). That test and the dialog are not changed here; a follow-up can wait for the sheet to stand still before it measures. The Playwright config has no WebKit project, so iOS Safari is not checked: whether the selection survives the tap on "Mark text" and whether the keyboard opens with the note (R19) are for Shaked's phone, as the Task 7 Handoff says. The selection in the e2e is made with `setSelectionRange`, not a finger. The changelog entry carries `Screenshot: img/<name>.png` (390 x 664 at scale 2 from this branch's build, taken by `tests/e2e/draft-marks.spec.ts`) and a second picture of the note pop-up, for the reason of Tasks 4 to 6.
- Task 8: files outside the Task 8 list, to keep tests and docs true: `server/draft-stats.js` (`summarize` passes `mark_count` on when the row has it, so the summary view and the view-as counts carry it), `server/openapi.js`, `docs/agents/api.md`, `docs/agents/mcp.md`, `docs/agents/mcp.he.md` and `public/llms.txt` (one sentence each that `GET /drafts` and `list_drafts` give the counts; English and Hebrew in `llms.txt` and the MCP docs), `docs/features/draft-marks.md`, `tests/unit/DraftList.marks.test.jsx` (new: the badge, singular, nothing for 0 or no count) and `tests/e2e/draft-marks.spec.ts` (next line).
- Task 8: the badge's e2e case is in `tests/e2e/draft-marks.spec.ts`, not `tests/e2e/draft-list.spec.ts` (unchanged): the flag is global to the local API and only that serial file turns it on and off, while `draft-list.spec.ts` runs in parallel with it (`fullyParallel`), so a case there that set the flag would race with it. The case opens `/` as the dev admin at 390 and 320 px: "3 marks" and "1 mark" beside the titles, nothing on a draft with none, the badge outside the row link, no sideways scroll, axe, then "2 marks" after a clear and no badge with the flag off.
- Task 8: details the plan left open, chosen small. `mark_count` is in the full list and in `view=summary` (the web app reads the full list, `list_drafts` the summary; the Files line says "summary"). With the flag on every draft has it, 0 included (the UI and the `list_drafts` row show nothing for 0); with the flag off the key is absent, so the REST and MCP answers are as before marks (`pick` in `server/view-as-redact.js` now leaves out a field the source does not have, so the view-as outline keys do not change). Published drafts are counted too (their marks stay readable, section 7). A locked draft listed to a caller that is not the browser has no `mark_count` key (its structure lists no extra field); it holds no marks anyway (I4). Singular forms as in 6.1: the badge says "1 mark" and the row " · 1 mark to fix (סימון אחד לתיקון)". The badge has the default (neutral) tone; the plan names none. The SQL: the flag is a scalar subquery on the caller (`$1`) alone, so it is read once per list, and the count is a correlated `count(*)` on `draft_marks_draft_idx` in the same statement, not a join (`COLUMNS` is unqualified and `draft_marks` has `id`, `user_id` and dates too): one statement, no extra query per draft.
- Task 8, for the validator: no text of sections 3, 5, 6 or 9 changes. The nearest is section 5 (REST), which names no field of the list: `mark_count` in the full list as well as the summary is a reading of the Task 8 Files line, not a change to section 5.
- Task 8: Task 9's Acceptance grep now reads "outside this plan": sections 6.2 and 6.3 and Task 9 itself name the phrase "comes in docs/plans/draft-marks.md", so a grep of the whole repository can never come back empty (checkpoint 5).
- Task 8: the changelog entry carries `Screenshot: img/<name>.png` (390 x 664 at scale 2, from this branch's build, taken by `tests/e2e/draft-marks.spec.ts` with `marks` on for the dev admin) instead of `Screens: /`: the CI picture job opens `/` as a fresh dev user with the flag off and no marks, so its picture would not show the badge. The e2e spec ran locally, 31 of 31, on Chromium (`PLAYWRIGHT_BROWSERS_PATH` as in Tasks 5 to 7; nothing installed).
- Task 9: files outside the Task 9 list, each one of the validators' leftovers: this plan's 3.4 (wording only: the click "uses the range stored at the press, once"; the old "never a fresh read" read as if no click ever reads the selection, while Task 7 lets a click with no press recorded read it; no behaviour change), `public/llms.txt` (the Hebrew marks sentence now says "while marks are on" and names `list_drafts`, as the English one does), `server/routes/drafts.js` with `tests/api/drafts.test.js` (`mark_count` counts `and not drafts.locked`, as `has_marks` does: a guard, since locking deletes the marks (I4); the new case puts a mark row on a locked draft by hand and expects 0; the query-budget tests are unchanged and pass), and `tests/e2e/draft-marks.spec.ts` (the Task 6 case "the dialog's word buttons grow a mark" waits until the dialog's box stands still, the stable-box poll of the Task 7 picture test, before its 44 px check; the check itself is unchanged).
- Task 9: also changed to keep the docs true now that the plan is done: `docs/agents/mcp.md` and `docs/agents/mcp.he.md` (the Marks section no longer says marks come "from Task 5"; the Hebrew one said "will be possible") and `docs/features/draft-marks.md` (a "Rollout and what is not checked" section). `docs/architecture/capabilities.md` and `docs/architecture/client-matrix.md` already had no `no: comes in` cell (Task 8 set the last ones), so neither changes; a grep for "comes in docs/plans/draft-marks.md" outside this plan finds nothing.
- Task 9, for the validator: the only text of sections 3, 5, 6 or 9 that changes is the 3.4 wording above (no behaviour, endpoint, user-facing text or limit changes). Section 5 does not name the `GET /drafts` count; the `not drafts.locked` guard mirrors the `has_marks` statement of section 5 and changes no answer while I4 holds.
- Task 9: open at the end, for Shaked's Handoff: the phone checks of R16 (long press in iOS Safari) and R19 (the selection survives "Mark text", the keyboard opens with the note pop-up, Enter saves); WebKit is not checked (the Playwright config has no WebKit project); a post whose stored text holds a `\r` (an API write) may make "Mark text" quote other characters (Task 7); "Mark text" stays enabled while the conflict banner is open (3.4 says it is always enabled while mark features are available; only "Mark words" has the conflict reason); the Grok cells of the three matrix rows stay `not checked` until Shaked's hand check (6.2).
- Task 9: the e2e spec ran locally on Chromium, 31 of 31 in six full runs in a row (`PLAYWRIGHT_BROWSERS_PATH` as in Tasks 5 to 8; nothing installed). The fixed case alone, `--repeat-each=10 --workers=1`: 80 of 80; the same without the wait failed 6 of 30 at 43.99994 px, so the wait is what holds it. With two workers `--repeat-each` runs copies of this serial file side by side, and one copy's `afterAll` turns the flag off under another (`marks_off`): that is a property of the repeat, not of the spec in a normal run.

## 12. Risks and open questions (each with the default taken)
| # | Question or risk | Default |
|---|---|---|
| R1 | Words or characters in mark mode? | Words (taps), as the owner asked for no finger work. A word is what stands between spaces, without edge punctuation (3.3). Characters come from edit mode's native selection. |
| R2 | Editable colour labels? | No: 5 fixed kinds, with "My note" for anything else. Changing a preset is one edit in `markKinds.js`. Whether these five are the requests Shaked makes most is not checked (only "shorten" has a trace in this repo); he sees them in the Task 5 try. |
| R3 | Marks on locked drafts? | No. 409, mode hidden, and locking deletes marks. A browser-sealed mark is possible later, but Claude could not read it anyway. |
| R4 | Old plain marks after the sealing cutover? | The encrypt job does not seal them. Marks are short-lived and new writes are sealed. Encryption stats do not count marks. |
| R5 | A short quote ("של") appears twice after edits, so it may re-anchor to the wrong word. | Take the nearest occurrence to the stored start. The list shows the quote, so the owner sees it. No context strings are stored. |
| R6 | Offline marking? | Not supported: a failed write rolls back with a toast. There is no queue. |
| R7 | Highlights inside the edit-mode textarea? | Not built: the list under the post instead. Revisit only if Shaked asks. |
| R8 | A new MCP tool would move the discovery baseline. | No new tool (I7). Only `get_draft`'s description and triggers change, to the text of section 6 that passed the gate. Never lower the baseline. |
| R9 | Edit and clear are two in-process calls, not one transaction. | The result says when marks stay open, and resolve is idempotent. |
| R10 | History of cleared marks? | None: the row is deleted and the revision of the edit is the record. |
| R11 | Mark removal without `useConfirm`. | The dialog is the confirm step, and the button always says "Remove mark". If the validator objects, confirm only when there is a note. |
| R12 | Poll cost. | Only while the open draft has marks, at the live-update rates, pausing after 10 min. No marks, no extra requests. |
| R13 | Marks from another device appear late. | On reload or a visibility change (one check). |
| R14 | A Hebrew prefix letter (ו, ה, ב) is part of the word. | Accepted: a word is everything between spaces, so the prefix, and forms like `ה-AI`, stay one word. Edit mode gives finer control. |
| R15 | A slash command "Fix my marks" (MCP prompt)? | Not built. `get_draft` already carries the instructions. A later task if Shaked asks. |
| R16 | iOS long press shows the callout in mark mode. | `user-select: none` and `-webkit-touch-callout: none` on the mark-mode text. Checked in the Task 4 Playwright run on WebKit if the project has it, else "not checked". A real iPhone: Shaked's try after Task 5. |
| R17 | Too many marks or abuse. | 100 open marks per draft. There is no hourly rate limit, and only the owner writes. |
| R18 | The mode button and the phone bottom bar. | Not in the bar: it has 35 px free at 390 px (History, Share, Export, Publish, Sign out and the hide tab fill it; measured), and the bar can be hidden. A text button beside the Lock button instead (3.1). |
| R19 | Real phones: does the selection survive the tap on "Mark text" (iOS Safari, Android Chrome), does the keyboard open with the note pop-up, does Enter save? | Not checked on a real phone: the design review had desktop Chromium only. The design does not rely on the selection surviving (it is read on `pointerdown`, before any blur), and the dialog opens in the same tap. Shaked checks it in the tries after Tasks 5 and 7. If a phone still loses the selection, the toast says so and mark mode covers the need. |
| R20 | Reading room in mark mode. | About 350 px of 664: the header is 182 px, the toolbar about 73 px, the bottom bar 56 px. If Shaked finds it tight, a later task lets the header scroll away in mark mode. |
| R21 | Marks in the MCP thread view (Claude web, ChatGPT)? | Not shown: the AI app reads them as text in every client. A later task with its own matrix rows if Shaked asks. |
| R22 | `get_draft_outline` and the edit results do not say that a draft has marks. | Accepted: `get_draft` does, and from Task 8 `list_drafts` does. The request phrases of section 6 point to `get_draft`. |

## 13. Status
- [x] Task 0: this plan (docs only), PR #993
- [x] Task 1: flag, table and kinds, PR #994
- [x] Task 2: REST routes, anchoring and lock cleanup, PR #996
- [x] Task 3: MCP reads and clears marks for every client, PR #998
- [x] Task 4: mark mode screen, PR #999
- [x] Task 5: tap to mark and the mark dialog, PR #1000
- [x] Task 6: marks list under each post, and the word buttons, PR #1001
- [x] Task 7: mark selected text in edit mode, PR #1002
- [x] Task 8: mark counts in the draft list, PR #1004
- [x] Task 9: finish and rollout handoff, PR #1005
