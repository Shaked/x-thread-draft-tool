# The draft master key can be rotated with one admin action

- After a new master key is added and deployed, "Re-wrap user keys" (Admin → Encryption keys, the `admin_rewrap_user_keys` tool, or `POST /api/admin/data-keys/rewrap`) moves every user key to the newest master. A check comes first; draft text is never re-encrypted.
- Admin status shows user keys per master, the last re-wrap, and when the old key variable can be removed.

Area: Admin
Screenshot: not needed, admin-only page
Link: https://github.com/Shaked/x-thread-draft-tool/issues/756
