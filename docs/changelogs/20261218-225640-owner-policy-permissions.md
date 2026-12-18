# Owner policy names the shared reply skill and the read-only hook

- The policy text now names the shared reply skill for task-issue comments and describes the read-only allow hook.
- No rule is widened. The owner's merge decides the policy.

Area: Docs
Link: https://github.com/Shaked/x-thread-draft-tool/pull/991

## Technical details
- `docs/operations/permission-policy.md` changes one wording line (the reply skill is `templated-responses`), adds section 6 for the read-only allow hook of the `permissions` member, and states that database calls are read by their query text only.
- No hook, settings file or `.claude/permissions.json` changes in this pull request.
