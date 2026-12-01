# Editor says when you are signed out

- When a save is refused because you are signed out, here or in another tab, the editor now says so and shows "Not saved" instead of "Saving..." forever.
- The message is "You are signed out. Your text is still here: copy it, then sign in again."
- Your text stays in the editor and is not written to the browser cache. Other save errors behave as before.

Area: Editor
Link: https://github.com/Shaked/x-thread-draft-tool/pull/215

## Technical details

# F4: signed-out editor message

- When a save gets 401 (signed out, here or in another tab), the editor shows "You are signed out. Your text is still here: copy it, then sign in again." and "Not saved" instead of "Saving…" forever. The text stays in the editor and is not written to the browser cache. Other save errors are unchanged.
