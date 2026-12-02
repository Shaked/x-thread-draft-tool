# Edit results carry the saved draft

- When an AI app edits a draft, the result carries the thread view of the draft as saved after the change.
- The text adds one line with the new version, the post count and the editor link.
- Before, the only thread view in the chat was the one drawn before the edit.
- A refused edit (the draft changed since it was read) still shows its error and no draft view.
- Not yet checked in real AI apps.

Area: AI apps
Link: https://github.com/Shaked/x-thread-draft-tool/pull/410

## Technical details

# AI apps show the draft after your edit

When an AI app changes a post, it now shows the draft as saved after the change, with its new version.
It no longer has only the view from before the edit to show.
