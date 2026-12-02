# Share links from inside AI app views

- The share card in an AI app now has a button to end its link, after an Are you sure step.
- The thread view now has a button to create a share link and show the card in place.
- Both buttons appear only when the AI app lets the view call tools. Other apps see no change.
- Creating a share link now also returns the draft id, so the card can end the link it made.
- Not yet checked in real AI apps; only a test host was used.

Area: AI apps
Link: https://github.com/Shaked/x-thread-draft-tool/pull/268

## Technical details

- MCP views (#189, T7): the share card can stop its link ("Stop this link", with an "Are you sure?" step), and the thread view can create one ("Create share link"). Both show only when the host can call tools from the view.
- `create_share_link` returns `draft_id`, so the card can stop the link it made.
