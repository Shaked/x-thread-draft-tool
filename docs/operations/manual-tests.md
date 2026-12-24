# Manual tests on real devices and AI apps

Nothing waits for these. CI cannot do them: they need a real phone, a real sign-in or a real AI app. The full steps of each are in [#430](https://github.com/Shaked/x-thread-draft-tool/issues/430), which is closed on purpose and still takes comments. Answer there with the device or app and `ok`, or one line per problem. A new manual test is a row here.

## AI apps

| Test | Where | Do | Expect |
|---|---|---|---|
| Buttons in the thread view | ChatGPT | "show my latest draft" | One row of three buttons, evenly spaced; each works |
| Thread view | Grok | "show my latest draft" | The thread, not an empty grey box |
| Edit shows only the change | ChatGPT, Claude, Grok | "make post 2 shorter", then the same in Hebrew | It edits first without asking, then quotes only post 2 |
| Rewrite to more posts | ChatGPT | Save a draft with 1 post, then "rewrite this draft as 7 posts" | The newest card says 7 posts and shows all 7 |
| Hebrew labels | ChatGPT, Claude, Grok | Ask in Hebrew for the latest draft, the list and a share link | Right to left, Hebrew labels; English labels when asked in English |
| Hebrew image requests | ChatGPT, Grok | `הסר את כל התמונות מהציוץ השני`, then `הזז את התמונה לציוץ הראשון`, without naming the app | It calls the image tool; note which one, or none |
| Grok: connect steps | Grok | Follow the Grok steps in [mcp.md](../agents/mcp.md) | The steps match what the page shows |
| What each app reads | Claude, Claude Desktop, ChatGPT, Grok, Codex | Ask for the server's instructions, prompts and resources | Note what each app reads; answers go into `clients.json` |
| Marks | Grok | Name the connector, then "fix what I marked in my draft" | It reads the note, edits the right words and clears the mark |
| Writing rules (flag on for your account) | Claude, ChatGPT, Grok | "add a rule: never use the word synergy", then "check my latest draft against my rules", then both in Hebrew | It adds the rule, names the post and the word, answers the open questions itself, fixes what failed without asking, checks again once and reports in at most three lines; note whether it checks a new draft without being asked |

## Phone, browser and Telegram

| Test | Where | Do | Expect |
|---|---|---|---|
| Bottom bar and spacing | Chrome on iPhone | Open the list and a draft, scroll to the end | The bar touches the bottom, no blank strip, even side margins |
| Drag posts | iPhone or Android; Safari on a Mac | Drag the second post above the first by its grip | It moves, the page does not scroll, the order is saved |
| Copy a post | iPhone | On a post with a link, tap Copy, **Copy text**, then **Copy link**; tap Copy again | The menu is by the button and stays open, each tap shows a tick and copies, and the last tap closes it |
| Mark text | Phone | Select text in edit mode, **Mark text**, save a Hebrew note; then a long press and a short brush stroke in Mark words | The selection and keyboard behave; the stroke marks the expected words |
| Writing rules (flag on for your account) | iPhone | Menu, **Writing rules**, **New rule** with a Hebrew name and word, save; then **Check rules** in a draft and tap a finding | The keyboard hides no field or button, and the tap selects the words in the post |
| A real answer from Jev (its key set) | Phone or computer | In a draft with one good and one stiff post, **Check rules**, **Judge**; again with a Hebrew draft | An answer within 10 seconds for each question that you agree with; note the ones you do not. That Jev answers and that the panel shows its answers is tested without you (workflow "Rule check with the real Jev"); only whether you agree is yours |
| Live update | Browser and an AI app | With a draft open, change post 2 from the AI app while you type in post 1 | Post 2 changes within about 5 seconds; your typing stays |
| Sign in again to save | Admin, sign-in older than 7 days | Change a flag | The pop-up closes by itself and "Flag saved." shows, with no second Save |
| Telegram notices | The bot's chat | Read the next "Production is live" message | A green check mark, **Thread Draft** in bold, the links "Open production" and `Commit <id>`, no "Nothing needed" |
| Admin pages | Phone and computer | Open each entry of the admin menu | Real numbers or rows on every page, no sideways scroll |
