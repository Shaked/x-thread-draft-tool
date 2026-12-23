# Agents merge reviewed work without asking

- Once a change is reviewed, an agent can merge it into this app without stopping to ask the owner.
- Only a merge of the exact reviewed version is let through; anything else still asks or is refused.
Area: Security
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1006

## Technical details
`scripts/permission-policy-hook.mjs` returns `allow` for one command, matched on the whole text:
`gh api -X PUT repos/Shaked/x-thread-draft-tool/pulls/<n>/merge -f merge_method=merge -f sha=<40-hex sha>`,
optionally with `--jq '.merged,.sha'`. Another repository, a short sha, another merge method, a flag or a chained
command is not allowed. Deny rules still win. `docs/operations/permission-policy.md` section 5 says so; tests cover the
allowed form and 14 near misses.
