# Coding agents get every rule from the start

- Claude Code now loads the repository rules in every session, before it does any work.
- The guide next to them is shorter and says each rule once.

Area: Docs
Link: https://github.com/Shaked/x-thread-draft-tool/pull/PRNUM

## Technical details

`CLAUDE.md` imports `AGENTS.md` with `@AGENTS.md`. A sentence that asked Claude to read the file loaded it only when Claude chose to open it: https://code.claude.com/docs/en/memory. The rules that `CLAUDE.md` repeated from `AGENTS.md` or the changelog guide are gone, and the plan status step names the queue issue, because `docs/plans/current.md` only points there.
