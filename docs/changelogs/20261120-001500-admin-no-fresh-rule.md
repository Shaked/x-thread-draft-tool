# Admin no longer needs a recent sign-in

- When the owner approves an MCP connection, admin tools are now given for 24 hours whatever the age of the sign-in.
- The rule that needed a sign-in within 10 minutes is removed, with its sign in again hint.
- Other checks stay: owner identity, MCP only, the off switch, and revoking ends admin. The admin guide is updated.

Area: Admin
Link: https://github.com/Shaked/x-thread-draft-tool/pull/253

## Technical details

# Admin: no sign-in age rule
- Approving the MCP connection as the owner (GitHub id 960015) gives admin tools for 24 hours whatever the age of the sign-in. The 10-minute fresh sign-in rule and its "sign in again" hint are removed. The guide is updated.
