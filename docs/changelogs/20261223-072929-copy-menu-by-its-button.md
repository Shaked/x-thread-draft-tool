# Copy opens next to its button

- The Copy menu of a post opens right by its button, on phones too, and stays open so you can copy the text, then the link, then an image.
- What you copied gets a tick in the menu. A post with only text is copied with one tap.
- A message on screen no longer covers a menu you open.

Use: Tap Copy on a post with a link, then Copy text, then Copy link.
Area: Editor
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1040

## Technical details

`Menu`: `anchored`, item `keepOpen` and `icon`, a flip above the button when only that side has room; opening a menu takes the toast away. `PostCopyMenu` and `PostBox` share `useCopied`.

Screenshot: ![The tick after one tap, the open menu with Copied text, and the menu above its button, at 390 px](img/20261223-072929-copy-menu-by-its-button.png)
