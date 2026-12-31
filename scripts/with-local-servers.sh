#!/usr/bin/env bash
# Runs a command while the built app of <folder> answers on port 4173 and its local API on 8787, then stops both.
#
#   scripts/with-local-servers.sh <folder with a built app> <command...>
set -euo pipefail
app=$1
shift
logs=$(mktemp -d)
for port in 8787 4173; do
  if (exec 3<>"/dev/tcp/127.0.0.1/$port") 2>/dev/null; then echo "with-local-servers: port $port is in use" >&2; exit 1; fi
done
cd "$app"
node scripts/dev-api.mjs > "$logs/api.log" 2>&1 &
api=$!
node node_modules/vite/bin/vite.js preview --host 127.0.0.1 --port 4173 --strictPort > "$logs/preview.log" 2>&1 &
preview=$!
cd "$OLDPWD"
trap 'kill "$api" "$preview" 2>/dev/null || true; wait "$api" "$preview" 2>/dev/null || true' EXIT
for _ in $(seq 60); do
  if curl -sf -o /dev/null -XPOST http://127.0.0.1:4173/api/dev/token -H 'content-type: application/json' -d '{"login":"ci-probe"}'; then
    "$@"
    exit
  fi
  sleep 1
done
echo 'with-local-servers: the app did not answer in 60 seconds' >&2
tail -20 "$logs/api.log" "$logs/preview.log" >&2
exit 1
