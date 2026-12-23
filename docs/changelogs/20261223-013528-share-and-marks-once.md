# Simpler code behind Share and marks

- The Share menu and the marks work as before. Each now has one piece of code where it had two copies.

Area: Editor
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1035

## Technical details

Weekly cleanup (#1032). `ShareLinkButton.jsx`: one `copyLink` in place of `share` and `oneTime`. `useMarks.js`: one `patchKeeper` in place of the same block in `sendRange` and `update`.

Screenshot: ![The Share menu open in the editor, at 390 px](img/20261223-013528-share-and-marks-once.png)
