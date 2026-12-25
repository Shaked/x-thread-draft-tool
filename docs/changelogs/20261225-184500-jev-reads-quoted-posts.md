# Jev now reads the posts your draft quotes

- When you ask Jev to judge a draft, it now also gets the words of each post from X that the draft quotes, so an explanation in a quoted post counts.
- The Check rules dialog says that these words go to Jev. Pictures still never do.
- When X does not give the words of a post, Jev is told only that a post is quoted, as before.

Area: AI apps
Link: https://github.com/Shaked/x-thread-draft-tool/pull/PRNUM
Use: Open a draft that quotes a post, tap Check rules, and tap Judge.
Screenshot: ![Check rules says that Jev gets the quoted posts, at 390 px](img/20261225-184500-jev-reads-quoted-posts.png)

## Technical details

Implements docs/plans/rule-check-judges.md Task 5. Seen on the iPhone 27.3.1 draft: the AI app had to pass the rule about explaining terms over Jev, because the explainers are in two quoted posts. `server/judge/quoted.js` reads a quoted post's words from X's public oEmbed address (no key; only the post's address goes to X; at most 8 posts, 2.5 seconds, 1,500 characters each), and `statePost` in `server/judge/jev.js` gives them to Jev as `quoted_post`. A stored answer names the posts whose quote Jev read (`quoted`), so a skip of Jev on such a post is a check, and a skip on a post with an unread quote or an image still is not. Not checked against the real X address from here: the tests use a stand-in.
