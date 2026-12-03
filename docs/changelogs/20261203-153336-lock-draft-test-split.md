# The lock-draft tests run in three files

- One slow test file for locking a draft went over its time limit on the build server, so it is now three smaller files.
- Every test is kept with the same checks. No time limit was raised.
- Each file now takes about 1.2 to 1.5 seconds where the old file took 2.3 seconds on the same machine.

Area: Speed
Screenshot: not needed, tests only
Link: https://github.com/Shaked/x-thread-draft-tool/pull/748
