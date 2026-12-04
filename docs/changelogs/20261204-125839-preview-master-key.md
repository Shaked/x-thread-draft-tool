# Preview works with its own master key

- A Preview deploy copies Production data, whose draft keys are locked with a master key that Preview does not have. Writes there failed with 503, so the deployed smoke test failed.
- On Preview only, the next write now makes a fresh draft key under Preview's own master and seals with it. Copied Production drafts read as "This draft could not be opened".
- Production and local runs are unchanged: a missing master key still stops every write with 503. Nothing is deleted.

Area: Security
Screenshot: not needed, server only
Link: https://github.com/Shaked/x-thread-draft-tool/issues/770
