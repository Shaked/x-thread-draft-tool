# An AI app can now look at the pictures of your draft when it checks your rules

- A rule check now gives your AI app a link to each picture of the draft, so it can look before it answers a rule about pictures.
- A link to a private picture works for 10 minutes and only for that picture. Your pictures stay private.
- The check also lists each quoted post, so the app knows what to open.

Area: AI apps
Link: https://github.com/Shaked/x-thread-draft-tool/pull/PRNUM
Use: Ask your AI app to check a draft that has pictures. It should open them and answer the picture rules itself.
Screenshot: not needed, no page changes; only what a rule check gives an AI app

## Technical details

Implements docs/plans/rule-check-judges.md Task 4. Seen on the iPhone 27.3.1 draft: the app got the bare address of the private image store, which opens for nobody, and reported the picture rule as `not_seen`. `GET /drafts/:id/rule-check` and its two write routes add `attached` when the check has questions (`attachedOf` in `server/routes/rule-check.js`, signed with `signPosts`); `check_writing_rules` passes it on while a question is open and its text says to open the links. Not tried in a real AI app: whether Grok can open a picture from a link is not checked.
