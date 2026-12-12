#!/usr/bin/env bash
# SessionStart hook. In a Claude Code cloud session, install every plugin of the public
# shaked-plugins marketplace (github.com/Shaked/ai) at user scope, inside the session's own
# container. Writes nothing in the repository. Always exits 0. Locally it does nothing.
[ "${CLAUDE_CODE_REMOTE:-}" = "true" ] || exit 0
[ "${XT_CLOUD_PLUGINS:-on}" = "off" ] && exit 0
command -v claude >/dev/null 2>&1 || exit 0
MARKET=shaked-plugins
SOURCE=Shaked/ai
MP="$HOME/.claude/plugins/marketplaces/$MARKET/.claude-plugin/marketplace.json"
[ -f "$MP" ] || timeout 60 claude plugin marketplace add "$SOURCE" >/dev/null 2>&1 || true
[ -f "$MP" ] || { echo "cloud-plugins: could not add $SOURCE" >&2; exit 0; }
names=$(node -e 'for (const p of JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).plugins) console.log(p.name)' "$MP" 2>/dev/null)
have=$(timeout 30 claude plugin list --json 2>/dev/null || true)
for p in $names; do
  case "$have" in *"\"$p@$MARKET\""*) continue ;; esac
  timeout 60 claude plugin install "$p@$MARKET" --scope user >/dev/null 2>&1 \
    || echo "cloud-plugins: $p@$MARKET not installed" >&2
done
exit 0
