update_post and PATCH /api/drafts/:id/posts/:postId can set or clear one post's embedded tweet (`embeddedTweet`: a tweet link or null), alone or with text (#658).
Only the sent keys change; images, order and other posts stay as they are.
The tweet-link rule moved to `server/tweet-url.js`, shared with the markdown view.

Area: Drafts
Link: https://github.com/Shaked/x-thread-draft-tool/issues/658
Screenshot: not needed, no UI change
