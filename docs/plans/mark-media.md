# Plan: marks on images, the embedded post and whole posts

Issue #1147, "Mark mode should show images and embeddings". Base: `docs/plans/draft-marks.md` (marks on words, done) and
`docs/plans/draft-marks-brush.md` (the brush, done). Task 1 added the original media marks. Task 2 follows the revised issue and the Thread Studio design.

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

### 3.1 Read and mark in place

With `mark_media` on, `MarkMedia` shows the post text’s images and embedded post together. One full image fits the frame without cropping. Its thumbnails select the target for one row of actions. A count stays on each marked thumbnail. A missing embed preview leaves the link and its actions available.

Use **Remove** or **Redraw** right beside the item. **Undo** clears a removal request and leaves the asset in the draft. **Note** replaces that row with an input, then restores the row after typing. Only a nonempty comment creates a mark. A second comment gets a separate row.

### 3.2 Ask AI

**Image**, **Embed**, **My posts** and **Diagram** work on every post, including an empty one. Each tap on Image adds an independent request. The other three actions toggle. A check, a count and one reserved line of feedback explain the result. My posts plus Embed asks the AI to search the writer’s past X posts and embed the result. Applying a request never opens an editor or calls the AI.

### 3.3 Review

The count under the post opens `MediaReview` in the marks list. Each row names its target and lets the writer change the action, type details or clear only that mark. Only a diagram offers language and direction. Without instructions the AI infers its steps from the post. A stale mark says “Image removed” or “Embed changed” and retains the original address. Retry belongs beside the failed request.

## 4. Data, REST and MCP

- `db/migrations/031_mark_targets.sql`: `draft_marks.target` (`text` by default) and `draft_marks.options` (jsonb, a diagram's choices). Only
  added columns. A mark that is not on words keeps the range 0..1 in the row (the columns are not null), which no read shows.
- Kinds (`src/utils/markKinds.js`): each kind lists its targets. New kinds: `remove` (image, embed), `add_image`, `add_embed`, `find_mine`
  (post) and `diagram` (post, image). `note` is on every target. The five word kinds are unchanged.
- REST (`server/routes/marks.js`): `POST` takes `target` (`text` by default); an image mark takes `image`, the image's address as the post
  holds it; an embed can include its expected address in `embed`. `options` only for a diagram (`{ language, direction }`, defaults `post` and `reading`). The
  quote is set by the server: the image's address, the embedded post's link, or empty. A mark on an image or embed that is not in the post is
  409 `stale_media`. A read answers `target`, `options`, `image_index` (an image mark) and `start`/`end` null for a mark not on words; a mark
  whose image or embed left the post reads as `stale`. `PATCH` takes `kind`, `note` and `options`; a kind must fit the target.
- Anchoring (`src/utils/markAnchor.js`): one rule for the server and the browser. An image mark is `ok` while the post holds that address,
  with its place; an embed mark while the post's embedded post is the same link; a post mark always.
- MCP (`server/mcp/marks-text.js`): the marks text says, in English and Hebrew, that some marks are on an image, the embedded post or a whole
  post, gives each mark's place and the image's address or the link, the diagram's choices in words, and why a mark is stale. The JSON has the
  new keys. `tests/api/mcp-mark-media.test.js`.

- Creating any mark can include `request_id`, a fresh UUID per tap. A retry with the same body returns the same open mark. An embed request with a retry ID also supplies `embed`. The server holds the draft lock, checks ownership and the original target, compares the note and options, and rejects conflicting reuse with `409 request_conflict`.
- Migration `033_mark_requests.sql` reserves the request ID in the same transaction as the new mark. This prevents a delayed retry from recreating an already resolved request even when marker history is off. Only two UUIDs are kept, never a note or a quote. Deleting the draft removes the IDs. Older servers can ignore the table on rollback.
- On GET, exactly one `find_mine` and one `add_embed` on the same existing post point at one another through `linked_mark_id`. Resolving one leaves the other open. Ambiguous combinations stay independent. MCP shows the paired instruction in both languages and returns both IDs.

## 5. Feature flag

`mark_media` (`server/admin/flags.js`): `off` and `on`, chooser `admin`, no row seeded, so it reads as audience `admin` with `off` until the
admin sets it. Section "Mark media" of `/admin/flags`; `admin_set_flag` and `POST /api/admin/flags` set it. The browser reads it
(`useMarkMode` answers `media`); the server never reads it, so the routes and MCP take the new targets whenever `marks` is on.

## 6. Tasks

### Task 1. Original media marks (#1147, #1150)

Shipped the stored targets, diagram options, flag and initial previews.

### Task 2. Combine requests inline (#1147)

Replace the media dialog with the actions and review rows in section 3. Verify on a 390 px touch screen and 1280 px desktop with `tests/e2e/mark-media.spec.ts`. Cover repeated requests, lost responses, independent clearing, option changes, stale media and both languages through the real REST and MCP routes with the embedded test database. Retain the existing word-marking path.

## 7. Docs

`docs/features/draft-marks.md`, `docs/architecture/capabilities.md` (the marks rows), `docs/architecture/client-matrix.md` (row "Marks on
media in get_draft results"), `docs/agents/api.md`, `README.md`, a changelog file.

## 8. Not checked

A real phone, WebKit, VoiceOver and TalkBack. Whether an AI app does what a request asks (makes the diagram, finds the post) depends on the
app and its tools; the marks only say what is asked.
