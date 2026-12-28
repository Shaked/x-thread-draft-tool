# Writing and focusing a post

The same four-post fixture appears in the before and after folders. The browser runs the production build with a local test account and an in-memory API. Each PNG shows the viewport at device scale 2. The title and app actions in these pictures are the existing editor shell.

| Viewport | Original | Draft | Focused post | First field width before → after | Distance between the first two fields before → after |
|---|---|---|---|---:|---:|
| 320 × 664, dark RTL | [Before](before/320-dark-he-draft.png) | [Draft](after/320-dark-he-draft.png) | [Focus](after/320-dark-he-focused.png) | 270 → 288 | 519 → 258 |
| 390 × 664, light | [Before](before/390-light-en-draft.png) | [Draft](after/390-light-en-draft.png) | [Focus](after/390-light-en-focused.png) | 340 → 358 | 519 → 258 |
| 768 × 800, light | [Before](before/768-light-en-draft.png) | [Draft](after/768-light-en-draft.png) | [Focus](after/768-light-en-focused.png) | 614 → 688 | 495 → 245 |
| 1280 × 800, dark | [Before](before/1280-dark-en-draft.png) | [Draft](after/1280-dark-en-draft.png) | [Focus](after/1280-dark-en-focused.png) | 705 → 552 | 495 → 245 |
| 1280 × 800, light RTL | [Before](before/1280-light-he-draft.png) | [Draft](after/1280-light-he-draft.png) | [Focus](after/1280-light-he-focused.png) | 705 → 552 | 495 → 245 |

Values are CSS pixels from `getBoundingClientRect()`. Distance is measured between the tops of the text areas. At 50 em of available composer width, the outline takes the space beside the post. In these captures there was no horizontal page overflow. Every visible composer action measured at least 44 × 44. At 125% and 200% root font size the composer controls stayed inside the viewport. With the original page shell at 200%, Sign out crossed the edge at 390 and the top app bar crossed it at 768. A resized viewport checks the typing area and fixed bars. A physical software keyboard and device safe areas were not checked.

## Interaction checks

The phone post fills its row, with the 16 px gutter inside the post. At 390 px the writing field is 358 px wide. The embedded post fits the same column. The keyboard history check moves through the three comparison views to Restore and waits for focus on the new revision after the list reloads. The stale tab check answers conditional reads with 304 so it cannot see an edit made elsewhere until the writer asks for it.

Run `tests/e2e/thread-focus.spec.ts` and `tests/e2e/editor-posts.spec.ts` against the local test API. The focus checks compare the same textarea node, a backward selection, its viewport offset within one pixel, the URL, one PATCH and the saved text. They exercise a failed save, retry, keyboard navigation, a height change, both directions of reorder, cancellation and the end of the thread. The upload case holds the response through an edit and a post change. The embed case uses a local delayed widget and checks the next field's exact top.

On the original build, the existing keyboard test missed the first arrow in six of six attempts. A trace showed pickup at 205.5 ms, ArrowDown at 211.1 ms and listener registration at 215.3 ms. The vertical keyboard sensor now listens immediately, tracks the destination id for a fast drop and scrolls just enough to reveal that row. The existing keyboard test and the rapid sequence each passed eight repetitions. Pointer reorder passed three repetitions. Pointer and touch sorting still use dnd-kit. Its transform and transition reach the wrapper through CSS variables. Posts changed by another app retain their highlight.

## Composer behavior

- Focus and the outline are local views. They keep keyed posts mounted, hide other fields during focus and call the existing editor for edits. Reordering preserves the post id. Removal uses the displayed position so repeated ids cannot remove two posts. Published and view-as restrictions stay in effect.
- The image picker accepts four images per post and checks the 5 MB limit before compression. Locked drafts seal uploaded files in the browser and open them there for display. A late upload appends to the latest post at its current position. The carousel clamps the displayed index after removal. Pasted image URLs are checked after 500 ms.
- The widget reserves space before loading. It starts within 200 px of the viewport or immediately when IntersectionObserver is unavailable. An embed that needs more space can grow to fit.
- Mark text captures the selection on pointer or key press before focus can move. An assistive click with no preceding press reads it at click time. The action trims surrounding spaces, rejects empty selections and enforces the existing 1,000 character limit. The note opens in that gesture and waits for pending edits before creation.

## The complete editor

These captures show the integrated app bar and post outline. The phone keeps Undo and Review within reach. A laptop uses the same column for the outline, Review or the colour picker. The first table above records the earlier composer comparison with the original app bar.

The brush test also delays the response while Undo restores a pair of highlights. It adds a highlight on a different post before releasing that response. The original pair must return to their exact ranges, and the next Undo must remove only the new highlight. The server restores all the ranges in one transaction. The browser uses the first mark’s write queue, so another post can accept input while it finishes.

| Screen | Writing | One post | Words and media | Colour | All requests |
| --- | --- | --- | --- | --- | --- |
| 320 × 664, dark RTL | [Draft](editor/320-dark-he-draft.png) | [Focus](editor/320-dark-he-focus.png) | [Mark](editor/320-dark-he-mark.png) | [New marker](editor/320-dark-he-new.png) | [Review](editor/320-dark-he-review.png) |
| 390 × 664, light | [Draft](editor/390-light-en-draft.png) | [Focus](editor/390-light-en-focus.png) | [Mark](editor/390-light-en-mark.png) | [New marker](editor/390-light-en-new.png) | [Review](editor/390-light-en-review.png) |
| 390 × 664, dark RTL | [Draft](editor/390-dark-he-draft.png) | [Focus](editor/390-dark-he-focus.png) | [Mark](editor/390-dark-he-mark.png) | [New marker](editor/390-dark-he-new.png) | [Review](editor/390-dark-he-review.png) |
| 768 × 860, light | [Draft](editor/768-light-en-draft.png) | [Focus](editor/768-light-en-focus.png) | [Mark](editor/768-light-en-mark.png) | [New marker](editor/768-light-en-new.png) | [Review](editor/768-light-en-review.png) |
| 1280 × 860, light | [Draft](editor/1280-light-en-draft.png) | [Focus](editor/1280-light-en-focus.png) | [Mark](editor/1280-light-en-mark.png) | [New marker](editor/1280-light-en-new.png) | [Review](editor/1280-light-en-review.png) |
| 1280 × 860, dark RTL | [Draft](editor/1280-dark-he-draft.png) | [Focus](editor/1280-dark-he-focus.png) | [Mark](editor/1280-dark-he-mark.png) | [New marker](editor/1280-dark-he-new.png) | [Review](editor/1280-dark-he-review.png) |

The fixture has three posts, mixed Hebrew and English text, a long custom marker and two simultaneous media requests without notes. The captures use local sample responses, both header directions and both themes. A check at 320, 390, 768 and 1280 CSS pixels covered nine states per combination of direction and theme. It repeated writing, marking, Review and New marker with 200% text. It checked viewport width and the size and horizontal position of visible controls. These captures use simulated touch and viewport dimensions.

The browser checks in `tests/e2e/mark-kinds.spec.ts` open the picker on a 390 × 664 screen and compare a Hebrew word’s position before and after Cancel. Name, the colour input, Next unused and Cancel must be visible, with the word above the panel. On a laptop the checks open Review, open New marker, cancel, return and jump to another post. The same text column must keep its position through both panels. `draft-marks.spec.ts`, `mark-brush.spec.ts` and `mark-media.spec.ts` check position and the saved marks after Undo. The screenshot scenarios in `screens.spec.ts` use the local test API.
