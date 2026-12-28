# Account markers and suggestions from saved notes

[Issue #1148](https://github.com/Shaked/x-thread-draft-tool/issues/1148) builds on [word marks](draft-marks.md), [media marks](mark-media.md) and the [Thread Studio design](1149-thread-studio.md). The original Settings-only form and preset scan are superseded by the reopened issue.

## 1. Goal

Keep the five familiar positions while letting the owner change their meaning. Reuse a note as a marker in the editor. Separate the frequency of saved marks from the recurring requests that have no marker yet.

## 2. Marker identity and appearance

`src/utils/markKinds.js` is shared by REST, the editor and MCP. A built-in kind has its original English and Hebrew instructions. Labels name the actions, and different underline styles help distinguish colors. A new built-in can use a string kind without a schema change.

| Slot | Default label | Seed | Underline |
| --- | --- | --- | --- |
| `hebrew` | Fix the Hebrew | `#eab308` | Solid |
| `voice` | Rephrase like me | `#3478ef` | Wavy |
| `shorter` | Make it shorter | `#16a34a` | Dashed |
| `clearer` | Make it clearer | `#f97316` | Dotted |
| `note` | My note | `#db2777` | Double |

An override takes one position in the word toolbar. Its target is always `text`. A native `note` remains available for free text, including on images, embedded posts and whole posts. Custom markers can cover any combination of the four targets. Their swatches use the first letters of the first two words of the name.

The palette uses stored six-digit color seeds. A replacement starts with the original seed. Each new marker starts with an unused color chosen locally. The owner may choose any color, including one already in use. The previous turquoise color remains the fallback for markers created before colors were saved. The account limit is 20 custom markers, separate from the five slots.

## 3. User experience

### 3.1 Markers page

At `/settings/markers` the owner edits and restores the five slots in place, then manages other markers and their targets. Names are unique without regard to case. A replacement can keep the name of its own slot. The server reserves other built-in names so restoring a slot cannot introduce duplicates.

Show suggestions separately from usage. A result gives its proposed name, instruction, targets, number of distinct notes and up to three original examples. Add accepts the suggestion in one step. Edit opens the same inline form as the editor. Both use the color picker.

### 3.2 Editor

A new marker starts with the selection's target and any note the writer entered. The writer names it and can keep or change the suggested color. The picker includes hue, a custom color control, hexadecimal input, preview and Next unused. A cancel or failed save leaves the note, selection and scroll position intact. A retry reuses the same creation request ID.

`kindOfMarker` exposes the revision as the toolbar kind. `kindsFor` replaces the appropriate word slots in order and appends other applicable custom markers. A version change prevents adjacent marks with different meanings from being merged. Existing marks carry their saved definition even if that revision is no longer active.

### 3.3 Suggest markers

Opening the page reads usage without a Jev call. The server counts each open and retained application on an unlocked draft once, including marks without a note. It orders the result by count and labels each kind as a default, override or custom marker. Old revisions retain their own labels and counts.

Only a requested scan sends information to TypeSafe. The first request selects the owner's nonblank notes from open and retained marks on unlocked drafts. Each subsequent page checks the eligibility and contents of the original set and active marker revisions. Later notes wait for the next scan. Editing a scanned note, removing a draft or changing the available markers invalidates that cursor.

`server/judge/marker-scan.js` separates the writer's requests into phrases. A second instruction can begin after “and preserve”, but “names and dates” and “U.S. English” stay together. Each page starts with up to 12 proposals on the first request and 36 on subsequent requests, subject to the payload budget. Jev answers yes or no to two questions.

1. Does this note clearly ask for the proposed change, and would that change add something missing from the active instructions for this target? The context includes usage counts. The catch-all free note does not cover a specific preference.
2. Does another excerpt request the same change, including in different words or another language? For larger sets, check up to three blocks of 160 prior groups at a time. Narrow the comparisons in both directions before checking pairs. Each signed cursor records the pending groups and position so the rest can resume. A match requires an affirmative answer for the individual pair.

A phrase can contribute to one group, and a note can support more than one group. An uncertain answer never establishes support. Count unique notes per group and suggest a marker at two or more. Requests use the writer's own words. Short generic requests for a source retain the familiar Add a source label. The legacy templates returned by GET do not restrict discovery.

No account identity, draft titles, post text, mark quotes or media are sent. The scan sends the notes and derived proposals, targets, instructions, usage and comparison questions. Jev's existing per-person and app call limits apply. The server stores no copy of the scan results.

### 3.4 Retained marks and concurrency

`db/migrations/032_mark_kinds.sql` supplies `custom_mark_kinds` and `mark_history`. Resolve deletes active marks and retains their kind, target and note in one statement while `mark_kinds` is on. The draft lock is acquired before removing marks. The note stays sealed for the same user, draft and mark ID. A locked draft keeps no history. Deleting a draft or account removes the related history.

Mark writes take the draft row lock before testing the number of marks in a separate statement. That statement sees the previous writer's committed count. An edit locks its mark against a concurrent resolve, writes only the changed text fields and leaves the draft version and revisions alone. The sealing gate runs before the transaction so the single-connection pool remains available. Non-text marks store the required range as 0 to 1 and expose null offsets. Word offsets fit the integer columns and use UTF-16 units. Diagram marks carry language and direction separately.

## 4. API and storage

The [API guide](../agents/api.md) and `GET /api/openapi.json` describe the routes. The OpenAPI test compares public operations with the router. Marker fields are private to the owner, with view-as access refused.

| Route under `/api` | Contract |
| --- | --- |
| `GET /mark-kinds` | Active markers, ranked `kinds_used`, total `marks`, custom limit and legacy templates. No note text is read for ranking. |
| `POST /mark-kinds` | Save `label`, `ask`, optional `color`, `targets`, `slot`, `from` and retry UUID `request_id`. A repeat with identical data returns the same active marker. |
| `PATCH /mark-kinds/:id` | Change name, instruction, color or targets. An optional `version` guards against concurrent changes. Repeating an unchanged edit returns the same revision. |
| `DELETE /mark-kinds/:id` | Retire this marker and restore its built-in slot, if any. |
| `POST /mark-kinds/suggest` | Start with an empty object or continue with the last `cursor`. Replace the previous results with each cumulative response. |

Marker writes serialize on the account row. The stable `id` is for managing the marker. Each edit retires the previous row and inserts an immutable revision with a new `kind` of the form `custom:<uuid>`. The first revision has the same `id` and `kind`. Its sealed JSON contains the name, instruction, color, slot and provenance. Later revisions also name the original ID and increment the version. Every row is sealed against its own UUID when sealing is on. Legacy rows read as version one.

Use the active `kind` on `POST /drafts/:id/marks` or when changing a mark's kind. The server checks the owner, target and active status under a shared lock. A stale version cannot create a new mark. Changing only the note of an older mark keeps that mark's original meaning. The marks ETag changes when a referenced revision is retired.

The scan returns `scanned`, `total`, `unmatched`, `partial`, `cursor`, `suggestions` and the usual usage totals. A signed, seven-day cursor is bound to the account and scan inputs. It contains compressed progress, numeric group indexes and a digest, with no notes or instructions. Only a verified signature, audience, subject and expiry allow progress to be opened. Retry a failed page using the last successful cursor. A 409 `scan_changed` requires a new scan. A 429 `judge_limit` leaves the last completed page available to resume when the limit resets.

## 5. Flags and limits

`mark_kinds` requires `marks`. It starts off until enabled by an administrator. With the flag off, marker management and application return 403 `mark_kinds_off`. Existing marks can still be read, edited and cleared. The server retains no new history with this flag off. Marker names have at most 40 characters and instructions at most 500. The existing cap of 100 marks on a draft is unchanged.

## 6. AI apps

### 6.1 `get_draft`

Marker management and scans belong to the person. AI apps read the marks through the same REST result. Each revision gets a separate “Custom marker <n> (סימון אישי <n>)” number. The name and instruction are quoted as user text. The JSON exposes the original definition in `marks[].marker` and the corresponding instruction in `mark_kinds[mark.kind]` with `custom: true`. Both language fields preserve the author's wording. Built-ins retain their original English and Hebrew instructions.

## 7. Verification

1. `tests/api/mark-kinds.test.js` and `tests/unit/markKinds.test.js` cover the five slots, the custom limit, retry, target checks, ownership, sealing and saved revisions.
2. `tests/api/marker-discovery.test.js` covers older retained notes, overlapping requests, equivalent active instructions, Hebrew, empty notes, locks, other accounts, usage limits and interrupted scans with fixed Jev answers.
3. `tests/api/mcp-mark-kinds.test.js` checks the REST result and both text and structured output of `get_draft` before and after restoring a default.
4. `tests/e2e/mark-kinds.spec.ts` exercises the editor and the Markers page with the local API and a stand-in for Jev.
