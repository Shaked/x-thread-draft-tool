# Test copies of the app save drafts again

- Test copies of the app can save and open new drafts again. The live app works as before.
- Drafts copied from the live app still show "This draft could not be opened" in a test copy.

Area: Drafts
Link: https://github.com/Shaked/x-thread-draft-tool/pull/772

## Technical details

# Preview works with its own master key

- Writes on Preview failed with 503: its copy of Production data uses a master key Preview does not have.
- On Preview only, the next write now makes a fresh draft key under Preview's own master.
- Copied Production drafts read as "This draft could not be opened" there. Production is as before.

Area: Security
Screenshot: not needed, server only
Link: https://github.com/Shaked/x-thread-draft-tool/issues/770
