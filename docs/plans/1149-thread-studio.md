# Keep the draft in place across the site

**Design and implementation · [#1149](https://github.com/Shaked/x-thread-draft-tool/issues/1149) · 2026-12-27**

[Design principles and tokens](../../DESIGN.md) · [Interactive preview](thread-studio/preview.html) · [Media requests](https://github.com/Shaked/x-thread-draft-tool/issues/1147) · [Markers and Jev](https://github.com/Shaked/x-thread-draft-tool/issues/1148)

Open the preview in a browser. The first selector changes the screen. Phone and Laptop change the layout. Light and Dark change the appearance. These controls belong to the preview. Data, counts, sign-in, permissions, saves, uploads, the Jev scan and admin changes are simulated. Reload the standalone preview to reset it.

## Walk through the proposal

| Start here | Try this | Look for |
| --- | --- | --- |
| Your threads | Open **Mapping a thread**, then **Focus** on post 2. Edit the Hebrew line and return to Draft. | The same words in both views. Check that one tap on a row opens the draft. |
| Draft | Open the menu beside **Saved**, expand **Share** and choose **Preview thread**. | Draft actions are grouped. The reader gets text and media without private notes or editing controls. |
| Mark mode | Brush a phrase. Scroll down through words. Toggle **Image** and **Diagram**. Clear **Embed** and select it again beside **My posts**. | A scroll leaves the count alone. A stroke changes it. The paired request explains what the AI will do without asking for a note. |
| Mark mode | Press **+** or **New marker**. Try **Next unused**, enter `#FF4172`, name the instruction, add it and mark a word. | A live preview, the active tool and the resulting underline. The name and text survive color changes. |
| Markers | Change **Make it shorter** to **Cut repetition**. Mark a passage, restore the default and inspect Review. | The third slot stays put. Existing marks carry their earlier instruction. |
| Jev | Expand **Keep my opening**, compare the example notes, edit or add the suggestion, then inspect **Marker usage**. | Suggestions disappear when added. The ranking stays separate. The sample graph illustrates overlapping themes. |
| Admin | Open Users, filter to Suspended, inspect a user, then return. Switch to Feature flags and change the sample audience. | Counts, labels and a visible current section. No external writes. |
| Design system | Compare page titles, inspect hex values and switch themes. | Heading alternatives, text contrast, marker samples, controls and feedback. |

**Preview boundaries.** Focus is a view of the same post. The laptop continuation panel and the placement of draft actions are exploratory. The screen selector includes public and privileged examples so a reviewer can see both. No route, permission, feature flag, API or production style changes here. Real autosave, upload, encryption, publishing, gesture edge cases and Jev classification belong to the later work.

## Implementation record

| Task | Where to look |
| --- | --- |
| 1. Layout and state | [Before and after](../screenshots/ui-1149-post/README.md), [UI guide](../../.claude/skills/ui-design.md) and [component reference](../architecture/ui-components.md) |
| 2. Home and library | [#1158](https://github.com/Shaked/x-thread-draft-tool/pull/1158) |
| 3. Draft and focused post | [Editor evidence](../screenshots/ui-1149-post/README.md) and `tests/e2e/thread-focus.spec.ts` |
| 4. Marking and media | [#1157](https://github.com/Shaked/x-thread-draft-tool/pull/1157), [Review and Undo](../features/draft-marks.md) |
| 5–6. Markers and Jev | [#1160](https://github.com/Shaked/x-thread-draft-tool/pull/1160) |
| 7. Reading, utilities and admin | [#1161](https://github.com/Shaked/x-thread-draft-tool/pull/1161) |

The implementation keeps the existing app bar, account settings and flag audiences. A phone uses its lower app bar for Undo, Review and draft actions. Swatches stay in the sticky header. On a wide screen the marker editor and Review use the space reserved for the post outline. The editor keeps one URL and one save queue. The comparison controls and sample navigation in the preview are there to explore the proposal.

## Implementation sequence

Each task should be independently reviewable. Build on the existing pages and shared components. Keep #1147 and #1148 as the owners of their respective behavior.

### Task 1. Establish layout and state baselines

- Capture existing library, editor, post, marker settings and admin states. Record column edges, text positions, toolbar heights and tab order at the sizes below. Include a long Hebrew draft with delayed media.
- Map the proposal to [shared UI](../architecture/ui-components.md), [tokens](../../src/styles/tokens.css) and the [style guide](../../.claude/skills/ui-design.md). Reconcile compact editor tabs, phone bottom actions, focus rings and header variants before updating those references together.
- Test common layout primitives first. Keep existing flags and header preferences. Store the post identity, visible range, pixel offset, focus and editing selection separately from persisted draft data.
- **Pass when** the same reference word stays in the viewport after a tool change and alignment holds at each breakpoint. The last line clears the toolbar, keyboard and safe area.

### Task 2. Home and thread library

- Keep `/` signed-out and signed-in states distinct. Show enabled providers only. Preserve Drafts, Published, creation, duplicate and delete. Keep the active tab and scroll position after returning.
- Make the entire title area an open action. Give options a separate target. On a laptop use spare width for the last authorized draft or selected row. Start with a single list on a phone.
- **Pass when** long RTL titles, no drafts, a loading list, retry, published rows and locked items fit. Locked items disclose no text, thumbnail or mark excerpt. A list update cannot make Delete target a different item.

### Task 3. Draft and focused post

- At `/draft/:id`, put title, status and posts on the same measure. Keep the existing composer and post identity. Focus is an optional view inside that route with previous, next and return. Never start a second autosave stream.
- Use the laptop outline or bottom actions. Show upload affordances on explicit add or drag. Reserve image and embed space. Keep History, Check rules, Share, Viewers, Export, Lock and Publish available under their current conditions.
- **Pass when** post edits, cursor and focus survive returning, tool changes, reorder and a failed save. Confirm the existing publish consequences before making a change. Verify no outbound X post.

### Task 4. Marking and media with #1147

- Separate vertical scroll, cancellation and a deliberate same-post brush. Keep tap and keyboard alternatives. Coalesce contiguous applications safely. Reserve feedback space and undo the last operation as a unit.
- Preserve the existing mark targets and diagram defaults. Associate each request with the actual post or asset. Let a writer select several requests with no notes and adjust them individually in Review.
- **Pass when** position and count assertions cover vertical scroll, pointer cancellation, selection, undo, note entry and recovery. Exercise two image requests, a comment plus removal, search plus embed, reorder, failed embeds and stale assets. Extend `tests/e2e/mark-media.spec.ts`.

### Task 5. Colors and marker management with #1148

- Reuse the same editor in the dock, side panel, `/settings/markers` and Jev. Default slots retain identity and order. Preserve a free-note path after repurposing slot five. Saving a marker snapshots its instruction, target and appearance for each new application.
- Use the seed order and contrast rules in DESIGN.md. Normalize hex, skip occupied colors, allow deliberate reuse and restore each built-in independently. Keep a failed form intact. Explain duplicate names and the 20-custom-marker limit.
- **Pass when** sequential adds get distinct colors through preset exhaustion. Test black, white and reused colors, cancel, retry, reload, deletion and account isolation. Verify earlier mark meanings before, during and after an override.

### Task 6. Jev discovery with #1148

- Use an explicit scan and align the disclosure with [#1153](https://github.com/Shaked/x-thread-draft-tool/issues/1153). Derive candidates from all eligible written notes, including retained resolved marks. Use yes/no checks for support. Exclude locked drafts, other accounts and already covered instructions for the same target.
- Allow several themes per note, deduplicate per theme and retain examples. Rank applications separately. Show empty, partial, failed, resumed and complete scans without blocking writing.
- **Pass when** the #1148 fixture returns three supporting notes for keeping the opening and two for line breaks, including one older than the newest 60. Renaming an equivalent custom marker must suppress that suggestion. Resume without double counting.

### Task 7. Reading, utilities and admin

- Keep `/x-thread-preview/:token` read-only. Exercise valid, expired, revoked and locked states while preserving fragment handling. At `/upload` show the destination, remaining slots, partial progress and expiry. Keep these public flows independent of editor navigation.
- Use the same reading width for `/about` and `/settings/{tokens,apps,privacy,rules,markers}`. Preserve deep links, recovery steps and feature gates. Keep sensitive values out of screenshots and analytics.
- Preserve `/admin` and its metrics, flags, keys, changelog, users, user detail and audit routes. Use section navigation on wide screens and the current section selector on small ones. Preserve filters on return. Use labeled rows when a table would overflow.
- **Pass when** access control remains enforced, a filtered user list survives a detail round trip and a failed admin change leaves the current value visible. Shared readers see no editing or admin controls.

## Checks before shipping any task

| Area | Evidence required |
| --- | --- |
| Layout | Capture 320 px, 390 × 664, 768 px and 1280 px in both themes. Include long English, Hebrew and mixed content, 200% zoom, large text, empty and populated states. No clipped actions or page-level sideways scroll. |
| Continuity | Measure the same word’s bounding rectangle before and after mark, undo, request changes, picker cancel and Review. At fixed dimensions allow at most 1 CSS px rounding. After keyboard or orientation changes restore the same text range in view. |
| Input | Test real touch events, keyboard-only use, visible focus, screen-reader names, reduced motion and 44 px controls. Test the soft keyboard and safe area separately from viewport emulation. |
| Recovery | Simulate offline save, retry, late image, stale target, expired link, interrupted scan and unauthorized access. Preserve input and prevent duplicate effects. |
| Contracts | Compare existing behavior and errors with [capabilities](../architecture/capabilities.md) and [client coverage](../architecture/client-matrix.md). Align the UI, REST and MCP or record an explicit reason in the correct matrix. Run tests in English and Hebrew. |

Use the established REST paths for marks (`/drafts/:id/marks`, individual updates and resolution) and kinds (`/mark-kinds`, individual changes and suggestions). Keep the `marks` and `mark_kinds` flags. Verify `get_draft` returns the applied meaning and that `update_post` and `update_draft` only resolve marks after a successful save. Preserve the documented browser-only actions and user-initiated scan boundary. No new endpoint is assumed.

For each PR, follow the repository’s [closed-loop checks](../operations/closed-loop.md). Compare the rendered UI with the same mock state, include the visible change in the changelog and verify any deployment.
