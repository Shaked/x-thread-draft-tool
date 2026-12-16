#!/usr/bin/env bash
# SessionStart hook. In a Claude Code cloud session, installs only the plugins the host's settings enable
# (shaked-plugins marketplace, github.com/Shaked/ai) at user scope, inside the session's own container. Writes nothing in the repository. Always exits 0. Locally it does nothing.
[ "${CLAUDE_CODE_REMOTE:-}" = "true" ] || exit 0
command -v claude >/dev/null 2>&1 || exit 0
MARKET=shaked-plugins
SOURCE=Shaked/ai
MP="$HOME/.claude/plugins/marketplaces/$MARKET/.claude-plugin/marketplace.json"
[ -f "$MP" ] || timeout 60 claude plugin marketplace add "$SOURCE" >/dev/null 2>&1 || true
[ -f "$MP" ] || { echo "cloud-plugins: could not add $SOURCE" >&2; exit 0; }
names=$(timeout 10 node -e 'const e=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).enabledPlugins||{};for (const [k,v] of Object.entries(e)) if (v===true&&k.endsWith("@shaked-plugins")) console.log(k.slice(0,-15))' "$CLAUDE_PROJECT_DIR/.claude/settings.json" 2>/dev/null)
have=$(timeout 30 claude plugin list --json 2>/dev/null || true)
set -f
while IFS= read -r p; do
  [ -n "$p" ] || continue
  [[ "$p" =~ ^[a-z0-9][a-z0-9._-]*$ ]] || { echo "cloud-plugins: skipped a plugin name that is not a plain name" >&2; continue; }
  case "$have" in *"\"$p@$MARKET\""*) continue ;; esac
  timeout 60 claude plugin install "$p@$MARKET" --scope user >/dev/null 2>&1 || echo "cloud-plugins: $p@$MARKET not installed" >&2
done <<< "$names"
exit 0
