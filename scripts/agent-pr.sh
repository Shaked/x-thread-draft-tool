#!/usr/bin/env bash
# Project wrapper for agent pull requests. Only `smoke` is here: it reads this app's deployed smoke run.
# branch, push, pr, checks and repo are in the pr-workflow skill (agent-pr.sh in its folder, from the
# pr-workflow@shaked-plugins plugin of the shared stack).
#
#   scripts/agent-pr.sh smoke [sha]            PASS/FAIL/SKIP lines of the deployed smoke run
#
# The repository is "repo" in .claude/stack.json. Only `smoke` calls the network.
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"

if [ "${1:-}" != smoke ]; then
  echo "agent-pr: branch, push, pr, checks and repo are in the pr-workflow skill (agent-pr.sh in its folder)" >&2
  exit 2
fi
shift

repo="$(python3 -I -c '
import json, re, sys
path = sys.argv[1]
try:
    config = json.load(open(path, encoding="utf-8"))
except (OSError, ValueError) as error:
    sys.exit(f"agent-pr: {path} is not readable JSON ({type(error).__name__})")
repo = config.get("repo") if isinstance(config, dict) else None
name = r"^[A-Za-z0-9_][A-Za-z0-9_.-]*/[A-Za-z0-9_][A-Za-z0-9_.-]*$"
if not isinstance(repo, str) or not re.match(name, repo) or ".." in repo:
    sys.exit("agent-pr: \"repo\" in .claude/stack.json must be owner/name")
print(repo)
' "$here/../.claude/stack.json")"

sha="$(git rev-parse "${1:-HEAD}")"
id="$(gh api "repos/$repo/actions/workflows/smoke-deployed.yml/runs?head_sha=$sha" --jq '.workflow_runs[0].id // empty')"
[ -n "$id" ] || { echo "agent-pr: no deployed smoke run for $sha yet" >&2; exit 1; }
gh run view "$id" -R "$repo" --log | sed 's/\x1b\[[0-9;]*m//g' \
  | grep -E '^[^	]+	[^	]+	[^ ]+ (PASS|FAIL|SKIP) |[0-9]+/[0-9]+ passed|##\[(notice|error)\]' \
  | sed -E 's/^[^	]+	[^	]+	[^ ]+ //'
