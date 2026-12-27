# Plan: markers of one's own, and markers suggested from past marks

Issue #1148, "Mark mode should have more markers". Base: `docs/plans/draft-marks.md` (marks on words, done) and
`docs/plans/mark-media.md` (marks on images, the embedded post and whole posts, #1147). One task, one PR.

## 1. Goal

1. More markers: next to the fixed kinds of `src/utils/markKinds.js`, an account has markers of its own, each a name (the label) and what
   the AI should do (the ask), for words, images, the embedded post or a whole post. Mark mode offers them like the fixed kinds, and an
   AI app reads their words in `get_draft`.
2. "Run Jev to scan all past markers to classify markers and find which markers should be added": Suggest markers reads the notes of the
   user's past marks, asks Jev which of a list of candidate markers each note asks for, counts the kinds the user used, and suggests the
   candidates that several notes ask for. One tap adds a suggestion as a marker.

## 2. Non-goals

- The fixed kinds and their colours do not change, and a marker cannot replace one.
- Jev does not invent new names: it classifies notes against the candidates of `src/utils/markerCandidates.js` (Jev answers yes or no,
  never words). A note that matches no candidate is counted as `unmatched`, so a later change can add candidates.
- No MCP tool for markers: the user manages them in the browser; an AI app reads them on the marks it fixes.
- Marks cleared before the flag was on are gone (resolve deletes them); the scan reads what was kept since, and the open marks.

## 3. UX spec

### 3.1 The Markers page (`/settings/markers`, `src/pages/MarkersPage.jsx`)

In the menu under Settings as "Markers", only with the flags `marks` and `mark_kinds` on. Section "Your markers": a form (Name, up to 40
characters; What the AI should do, up to 500; It can mark: Words, Images, Embedded posts, Whole posts) with "Add marker", and the list of
markers, each with Edit (the form becomes "Change marker" with "Save marker" and Cancel) and Remove (asks first). At 20 markers Add is
disabled with the reason.

Section "Suggest markers": "Scan my marks" asks the server (3.3). The answer shows how many notes and marks were read, the kinds used most,
and the suggestions, each with how many notes ask for it, its ask, up to 3 of those notes (quoted, `dir="auto"`) and "Add". A suggestion that
is added leaves the list. A refused scan (`judge_off`, `judge_limit`) shows the server's sentence in a danger banner.

### 3.2 In the editor

`useMarkMode` loads the markers (`GET /api/mark-kinds`) while mark features are available and `mark_kinds` is on
(`src/utils/customKinds.js`, one list per page, which the Markers page also sets). Markers for words are swatches after the five colours in
the mark mode toolbar and the mark dialog; every marker has the one colour `--color-mark-custom` with a line over and under the words, and
its swatch shows the first letters of its first two words, so markers differ by more than colour. The dialog's kind line shows the marker's
label and ask. Markers for images, the embedded post or a whole post are choices of "What should the AI do?" in the media mark dialog,
before "My note" for a request. Each post's marks list names a marker's mark by its label; a mark whose marker was removed (or is not
loaded) reads "Removed marker". A chosen marker that is removed falls back to the first colour.

### 3.3 Suggest markers (`POST /api/mark-kinds/suggest`)

The server reads the notes of the user's kept marks (3.4) and open marks, the newest 60 that have a note, and the candidates that are not a
marker of the user yet (a marker added from a suggestion keeps its `from`). It asks Jev one question per note and candidate:
"This post is a note that a writer left on a part of their own draft, for an AI app to act on. Does this note ask to …?", with the note as
the post. A candidate that at least 2 notes ask for (pass) is suggested, the most asked first. `kinds_used` counts every kept and open mark
by kind. The scan counts toward the user's 200 Jev requests a day.

### 3.4 Kept marks (`mark_history`)

With `mark_kinds` on, `POST /drafts/:id/marks/resolve` copies each mark it clears (id, kind, target, note as stored, created_at) into
`mark_history`, in the same statement. Locking a draft deletes its kept marks with its marks; they go with the draft and the account.

## 4. API (`server/routes/mark-kinds.js`)

`GET /mark-kinds` (`{ markers, candidates, limit }`), `POST /mark-kinds` (`{ label, ask, targets?, from? }`, 201, 409 `marker_exists` or
`too_many`), `PATCH /mark-kinds/:id`, `DELETE /mark-kinds/:id` (the row stays, with `removed_at`), `POST /mark-kinds/suggest`. A marker's id
is `custom:<uuid>`; a mark takes it as its `kind`, and `POST` and `PATCH /drafts/:id/marks` check that it is the user's, not removed, and
for the mark's target (400 otherwise). `GET /drafts/:id/marks` gives a marker's label and ask in `kinds`, with `custom: true`. Every route
is 403 `mark_kinds_off` with the flag off, and 403 for view-as. The label and the ask are one JSON body, sealed with the user's key when
sealing is on (field `markKind`, bound to the marker's id).

## 5. Flag

`mark_kinds` (off and on, admin audience at first, off for everyone until the admin sets it on `/admin/flags`, section "Markers"). Needs
`marks`. Off: no page, no menu entry, the routes answer 403, and nothing is kept on resolve.

## 6. AI apps

### 6.1 `get_draft`

A mark of a marker shows as "Custom marker <n> (סימון אישי <n>)", numbered in the order of the marks. Under "What each mark means", each
marker present has one line saying it is the user's own, then its name and its ask as quoted (`> `) lines: user text is never raw markdown.
A marker the route did not describe is shown by its id. The JSON `mark_kinds` has it with `label`, `label_he`, `en`, `he` (the user's words)
and `custom: true`.

## 7. Tasks

1. Everything above in one PR: migration `032_mark_kinds.sql`, the routes, the marks changes, the MCP text, the flag, the page, the editor,
   the docs, unit, API and E2E tests.
