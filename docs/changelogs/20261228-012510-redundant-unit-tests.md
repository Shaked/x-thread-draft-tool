# Fewer repeated checks

- We removed repeated tests for the editor, sign-in and character counts.
- We kept the checks for what people can do and what happens when a save fails.

Area: Speed
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1156
Screenshot: not needed, only tests change

## Technical details

The normal and fallback emoji counters still check exact weights. Both migration tests still check the default, the exact override and one millisecond beyond it. The access matrix checks every admin route for signed-out and non-admin callers. The real editor tests exercise entering and leaving mark mode. The MCP protocol tests check the content policy of each view. Tests for class names could not measure spacing in jsdom. No production code, time limits, shard weights or workflows changed.
