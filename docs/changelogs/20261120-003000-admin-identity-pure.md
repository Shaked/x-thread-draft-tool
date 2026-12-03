# Admin tools depend only on who you are

- Every MCP connection of the owner now gets the admin tools. Approving no longer grants admin separately.
- The 24-hour limit and the consent notice are removed.
- The off switch stays. REST and device tokens and other users still never get admin.
- Any app the owner connects gets admin tools until it is revoked in Connected apps. The admin guide is updated.

Area: Admin
Link: https://github.com/Shaked/x-thread-draft-tool/pull/260

## Technical details

# Admin by identity only
- Admin tools show for every MCP connection of the owner (GitHub id 960015). The approval step, the 24-hour limit, the consent notice and the `admin_until` check are removed. `ADMIN_DISABLED=1` stays as the off switch. The owner's guide is updated.
