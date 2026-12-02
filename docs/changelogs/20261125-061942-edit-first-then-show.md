# AI apps told to edit first, then summarize

- The server instructions and the skill now tell AI apps to make your change first, without printing the draft before.
- After the change they are told to say in one line what changed and quote only the changed posts.
- The skill gives these rules in English and Hebrew. A stale edit now says nothing was saved and what to call next.
- A new check fails when an edit result repeats posts that did not change. Not checked: what each AI app does with this text.

Area: AI apps
Link: https://github.com/Shaked/x-thread-draft-tool/pull/423

## Technical details

# AI apps change your draft first, then say what changed

AI apps are now told to make your change at once, without printing the draft first.
After the change they say in one line what changed and quote only those posts, in English or Hebrew.
