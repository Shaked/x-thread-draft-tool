# Merges after review run without a prompt

- The permission policy hook (`scripts/permission-policy-hook.mjs`) now allows one command: a merge of a pull request in this repository pinned to a full 40-character sha, `gh api -X PUT repos/Shaked/x-thread-draft-tool/pulls/<n>/merge -f merge_method=merge -f sha=<sha>`, optionally with `--jq '.merged,.sha'`. Auto mode no longer asks the owner before it.
- Any other text (another repository, a short sha, another merge method, a flag, a chained command) is not allowed by the hook. Deny rules still win.
- `docs/operations/permission-policy.md` section 5 says so; tests cover the allowed form and 14 near misses.
