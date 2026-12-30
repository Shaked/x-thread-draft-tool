# The live message shows a picture of what changed

- The picture in the live message shows the page that the update changed, with sample drafts in it.
- When an update changes nothing you can see, the message has no picture.

Use: Nothing to do. Look at the next live message.
Area: Admin
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1188

## Technical details

The picture job opened each page as a new account, so `Screens: /` was always the empty "No drafts yet" page, and changes inside the editor could name no better page. The account now has two sample drafts with marks, and `Screens: /draft/sample` and `Screens: /draft/sample mark mode` open the editor. The job also takes each page without the pull request's change and drops a picture that is the same (`scripts/changelog-screens.mjs --before`). `scripts/with-local-servers.sh` runs both versions, one after the other. The job skips its install and build when no entry names a page.

Screens: /draft/sample mark mode
