# Thread library checks

The local fixture contains four drafts and one published thread. The before views use the full-page capture. The after views of the list show the viewport so the fixed bar appears at the bottom of the phone. The signed-out examples reflect the local GitHub-only provider response.

| Viewport in CSS pixels | Title and first row start | First row link | Continuation panel | Bar |
|---|---:|---:|---:|---:|
| 320 × 664 | 16 | 147 × 44 | Hidden | 56 |
| 390 × 664 | 16 | 147 × 44 | Hidden | 56 |
| 768 × 800 | 44 | 147 × 44 | 256 | 44 |
| 1280 × 800 | 224 | 147 × 44 | 283 | 44 |

The browser kept all visible controls inside the viewport width, at least 44 px tall and wide, with standard, 125% and 200% root text at those widths and 640 × 400. These are Chromium measurements. Physical devices and browser zoom were not checked.

## Interaction and privacy

The original button and list notes are collected here. New draft and the sign-out controls stay in the existing app bar. Each title is a stretched link, with Duplicate and Delete as independent targets. The badge is outside the link and shows only a positive open-mark count supplied under the marks flag. A draft without a count has no badge.

Only the tab, draft identifiers and positions persist in memory for the current signed-in object. Opening the library reads both lists again. An unlocked item from that answer supplies the optional preview. A selected item that disappeared or became locked cannot supply a preview. No draft body, private mark, signed query string or image is stored for navigation.

The server duplicates the stored draft so temporary image links from the list never become stored addresses. Delete waits for confirmation and sends the displayed version with the original draft ID. A stale version refreshes both lists without retrying the deletion. The default dialog traps Tab and Shift+Tab. Both that dialog and the Rare controls start on Cancel and return focus on Escape. The accessibility audit verifies that the Hebrew title link in the list survives cancellation, independently of the preview heading.

The signed-out group keeps the brand and title together above the promise and three points. The column uses the dialog width on larger screens. Enlarged text can collapse the optional preview when two columns would crowd the controls.
