# The security check covers every library again

- A pull request is stopped when any library has a high or critical security problem, also one used only for development.

Area: Security
Link: https://github.com/Shaked/x-thread-draft-tool/issues/165
Screenshot: not needed, a CI and dependency change with no page change

## Technical details

The `audit` job in `.github/workflows/security.yml` runs `npm audit --audit-level=high` on all dependencies and blocks. Since 2026-11-17 it blocked only on production ones, because the `picomatch` advisory GHSA-fc5q-39xc-vjpf had no fix. `npm audit` no longer reports it. `npm audit fix` moves the locked `parse5` (high) and `hono` (low) to fixed versions. Four moderate findings stay; their only fix is a major change of `vite-plugin-pwa`.
