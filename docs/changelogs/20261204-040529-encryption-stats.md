# See how your drafts are encrypted

- Your settings page now shows how many of your drafts are encrypted, how many are still plain, and how many keep a plain copy.
- The admin sees the same counts for every account.
- The admin can set each account's old-draft mode (keep a copy, skip, or delete the copy).
- Each mode change asks the admin to type the account's login.
- Plain copies that are still kept for locked drafts are counted too.
- Only counts are shown, never your text.

Area: Security
Screenshot: not needed, counts and a select on two existing pages
Link: https://github.com/Shaked/x-thread-draft-tool/issues/764

## Technical details

`server/encryption-stats.js`; `GET /encryption`, `GET /admin/encryption`, `POST /admin/users/:id/encryption`; tools `encryption_stats`, `admin_encryption_stats`, `admin_set_user_encryption`. Discovery stats and floors were re-recorded with `--refresh-stats` because tools were added.
