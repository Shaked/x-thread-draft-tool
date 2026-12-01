# All Telegram messages share one layout

- The four Telegram messages (production live, smoke failed, try-preview, owner) now share one layout.
- Each has a headline, the title, and one main link that gives the link preview.
- Titles are cut to 120 characters and escaped, and only https links are kept.
- If Telegram rejects the formatting, the message is sent once more as plain text.
- The production failed message is now sent only when the smoke check really failed, so a cancelled run sends nothing.

Area: Admin
Link: https://github.com/Shaked/x-thread-draft-tool/pull/251

## Technical details

# Telegram notices use one template (#250)

- All four Telegram kinds (production live, production smoke failed, try-preview, owner) share one template: an emoji, bold headline, the commit or PR or issue title, and one main link that gives the link preview.
- Text from commits, PRs and issues is escaped; links must be https; a parse error is retried once as plain text.
