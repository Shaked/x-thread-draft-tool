# The draft master key can be rotated with one admin action

- After a new master key is added, "Re-wrap user keys" on the Encryption keys admin page moves every user key to it.
- The same action is in the admin AI tools. A check comes first, and draft text is never re-encrypted.
- Admin status shows user keys per master, the last re-wrap, and when the old key variable can be removed.

Area: Admin
Screenshot: not needed, admin-only page
Link: https://github.com/Shaked/x-thread-draft-tool/issues/756
