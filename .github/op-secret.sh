#!/usr/bin/env bash
# Prints the secret of the 1Password item with this title. Needs op and OP_SERVICE_ACCOUNT_TOKEN.
# Never run it where the output reaches a log: capture it, then mask it. The vault holds only what the public repositories read.
set -euo pipefail
vault='Public facing Github Shaked Projects'
item=$1
if [ -z "${OP_SERVICE_ACCOUNT_TOKEN:-}" ]; then
  echo "::error::The secret OP_SERVICE_ACCOUNT_TOKEN of the environment vault-public is not set (docs/operations/secrets.md)" >&2
  exit 1
fi
vaults=$(op vault list --format json | jq -r '[.[].name] | join(",")') || {
  echo "::error::1Password did not list the vaults: is the token of the environment vault-public the one of public-repos-read?" >&2
  exit 1
}
if [ "$vaults" != "$vault" ]; then
  case "$vaults" in
    *,*) echo "::error::The token must open the vault $vault and no other. It opens more than one." >&2 ;;
    *) echo "::error::The token must open the vault $vault. It opens one vault with another name: $vaults" >&2 ;;
  esac
  exit 1
fi
json=$(op item get "$item" --vault "$vault" --format json --reveal) || {
  echo "::error::1Password did not give the item $item: is it in the vault, with exactly this title?" >&2
  exit 1
}
jq -er '[.fields[]? | select(.type == "CONCEALED" and (.value // "") != "") | .value]
  | if length == 1 and (.[0] | test("\\s") | not) then .[0] else empty end' <<<"$json" || {
  echo "::error::The item $item needs exactly one password field with a value, without spaces or line breaks" >&2
  exit 1
}
