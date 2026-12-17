# Agent pull requests come from the shared stack

- Agents now get their pull request, contract test and metrics rules from the shared stack, so every project follows the same ones.
- The app itself does not change.

Area: Docs
Link: https://github.com/Shaked/x-thread-draft-tool/pull/981

## Technical details
- Removed the pr-workflow, contract-tests and metrics plugin folders. scripts/agent-pr.sh keeps only smoke, reading the repository from .claude/stack.json. The metrics values are in .claude/metrics.json.
