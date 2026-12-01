# Connected apps get their own page

- Connected apps now have their own settings page, and the API tokens page shows only API tokens.
- Both pages link to each other and the menu lists both. Old links to the tokens page still work.
- Docs and the API description now point to the Connected apps page for revoking an app.

Area: AI apps
Link: https://github.com/Shaked/x-thread-draft-tool/pull/330

## Technical details

- Connected apps have their own page at /settings/apps (Connect an AI app, Use with AI apps, Connected apps). /settings/tokens now shows only API tokens; both pages link to each other, and the menu lists both.
- Old links to /settings/tokens still work. The capability table lists the new page.
- Text that tells people to revoke an app now names the Connected apps page (/settings/apps) in the docs and the API description.
