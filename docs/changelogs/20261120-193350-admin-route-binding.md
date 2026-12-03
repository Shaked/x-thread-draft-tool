# Each admin tool reaches only its routes

- Over MCP, an admin tool can now call only the admin routes listed for it. Any other admin route answers not found.
- For example, the status tool can no longer reach a delete route.
- New tests check this and check that every admin tool and every admin route is matched.
- The planned web admin surface is not covered and must add its own check.

Area: Security
Link: https://github.com/Shaked/x-thread-draft-tool/pull/304

## Technical details

# Admin tools reach only their own routes
- On the MCP surface, an admin route answers only when its `METHOD /admin/...` key is listed for the caller's admin tool (`adminToolRouteKeys` in `server/mcp/admin-tools.js`); any other route gives the unknown-route 404.
- Tests in `tests/api/admin-guard.test.js` cover a delete route called from `admin_status`, the same route from `admin_delete_user`, and a check that every admin tool maps to a route and every admin route to a tool.
