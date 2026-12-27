# Plan: marks on images, the embedded post and whole posts

Issue #1147, "Mark mode should show images and embeddings". Base: `docs/plans/draft-marks.md` (marks on words, done) and
`docs/plans/draft-marks-brush.md` (the brush, done). One task, one PR.

## 1. Goal

In mark mode the owner sees each post's images and its embedded post, and can:

1. mark an image or the embedded post with a note (the issue's "view them and also mark them / add comments");
2. ask the AI for what a post lacks: an image, an embedded post, or a search of the owner's own X posts ("mark a request for missing
   image(s) / embeddings / search in my previous X posts");
3. ask the AI to remove an image or the embedded post ("ask to remove them");
4. ask the AI to make a diagram, with the language of its words and the direction of its flow, for a whole post or in place of an image
   ("ask to invent a diagram flow & language & direction"). The flow itself (the steps) is the mark's note.

An AI app reads these marks in `get_draft` like marks on words, does what they ask with the tools it has (`remove_image`, an image tool,
`update_post` with `embeddedTweet`, X search), and clears them with `resolve_marks`.

## 2. Non-goals

- The app does not make images, diagrams or searches itself: the marks are requests to the AI app the owner uses.
- No new MCP tool: the marks come in `get_draft` and clear with `resolve_marks`, as before.
- No marks on media in edit mode: the media marks show in each post's marks list in both modes, but are made in mark mode only.

## 3. UX spec

### 3.1 Where it shows (`src/components/MarkMedia.jsx`, under the text of each post card in `MarkView`)

Only with the flag `mark_media` (section 5) and mark features available. Under the post's text:

- its images as square buttons (96 px), named "Mark image N of post P"; a marked one has the accent border and its kind's short label, and is
  named "Image N of post P, marked: <label>"; a tap opens its newest mark, or a new mark on it;
- its embedded post (the editor's `TweetEmbed`, loaded lazily);
- a row of small buttons: "Mark embedded post" (only with an embedded post; it opens that mark or a new one) and "Add request" (a new mark on
  the whole post). Both are named with the post number.

The brush and taps work on the text only, so nothing here starts a stroke or a word tap.

### 3.2 The dialog (`src/components/MediaMarkDialog.jsx`, chosen by `MarkDialogHost` for a mark whose target is not `text`)

Title "Mark image", "Mark embedded post" or "Request". The image itself, or the embedded post's link (left to right); a mark whose image or
embed is gone says so in its place ("This image is no longer in the post.", "The embedded post changed or was removed."). Then:

- "What should the AI do?", one radio per kind of the target (a request lists "My note" last). A new mark starts on "My note" for an image
  or the embedded post, and on "Add an image" for a request;
- for "Make a diagram": "Words in" (The post's, Hebrew, English) and "Flow direction" (Reading direction, Right to left, Left to right, Top to
  bottom);
- "Note", whose help says what it is for with the chosen kind. "My note" needs a note, as on words.

Actions as in the word dialog: "Remove mark" (a saved mark), "Cancel", "Save". Save creates the mark or sends only what changed.

### 3.3 The marks list (`src/components/PostMarks.jsx`)

A media mark's row has an icon (image, link, plus) in place of the "Aa" sample, and where it points in place of the quote: "Image N",
"Embedded post" or "Whole post". Its stale badge says "Image removed" or "Embed changed".

## 4. Data, REST and MCP

- `db/migrations/031_mark_targets.sql`: `draft_marks.target` (`text` by default) and `draft_marks.options` (jsonb, a diagram's choices). Only
  added columns. A mark that is not on words keeps the range 0..1 in the row (the columns are not null), which no read shows.
- Kinds (`src/utils/markKinds.js`): each kind lists its targets. New kinds: `remove` (image, embed), `add_image`, `add_embed`, `find_mine`
  (post) and `diagram` (post, image). `note` is on every target. The five word kinds are unchanged.
- REST (`server/routes/marks.js`): `POST` takes `target` (`text` by default); an image mark takes `image`, the image's address as the post
  holds it; embed and post marks take no place. `options` only for a diagram (`{ language, direction }`, defaults `post` and `reading`). The
  quote is set by the server: the image's address, the embedded post's link, or empty. A mark on an image or embed that is not in the post is
  409 `stale_media`. A read answers `target`, `options`, `image_index` (an image mark) and `start`/`end` null for a mark not on words; a mark
  whose image or embed left the post reads as `stale`. `PATCH` takes `kind`, `note` and `options`; a kind must fit the target.
- Anchoring (`src/utils/markAnchor.js`): one rule for the server and the browser. An image mark is `ok` while the post holds that address,
  with its place; an embed mark while the post's embedded post is the same link; a post mark always.
- MCP (`server/mcp/marks-text.js`): the marks text says, in English and Hebrew, that some marks are on an image, the embedded post or a whole
  post, gives each mark's place and the image's address or the link, the diagram's choices in words, and why a mark is stale. The JSON has the
  new keys. `tests/api/mcp-mark-media.test.js`.

## 5. Feature flag

`mark_media` (`server/admin/flags.js`): `off` and `on`, chooser `admin`, no row seeded, so it reads as audience `admin` with `off` until the
admin sets it. Section "Mark media" of `/admin/flags`; `admin_set_flag` and `POST /api/admin/flags` set it. The browser reads it
(`useMarkMode` answers `media`); the server never reads it, so the routes and MCP take the new targets whenever `marks` is on.

## 6. Tasks

### Task 1: everything above (#1147)

Done means: the routes, anchoring and MCP text with tests; the flag; mark mode's images, embed and requests, the dialog and the list rows with
unit tests (`tests/unit/MarkMedia.test.jsx`); `tests/e2e/mark-media.spec.ts` at 390 px with touch and at 1280 px; the docs of section 7.

## 7. Docs

`docs/features/draft-marks.md`, `docs/architecture/capabilities.md` (the marks rows), `docs/architecture/client-matrix.md` (row "Marks on
media in get_draft results"), `docs/agents/api.md`, `README.md`, a changelog file.

## 8. Not checked

A real phone, WebKit, VoiceOver and TalkBack. Whether an AI app does what a request asks (makes the diagram, finds the post) depends on the
app and its tools; the marks only say what is asked.
