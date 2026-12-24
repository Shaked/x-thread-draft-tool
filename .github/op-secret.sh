#!/usr/bin/env bash
# Prints the secret of the 1Password item with this title. Needs op and OP_SERVICE_ACCOUNT_TOKEN.
# Never run it where the output reaches a log: capture it, then mask it. The vault is named, not an op:// reference, as those refuse "&".
set -euo pipefail
item=$1
if [ -z "${OP_SERVICE_ACCOUNT_TOKEN:-}" ]; then
  echo "::error::The secret OP_SERVICE_ACCOUNT_TOKEN of the environment vault is not set (docs/operations/secrets.md)" >&2
  exit 1
fi
json=$(op item get "$item" --vault 'Agent Runtime Secrets & Github Actions' --format json --reveal) || {
  echo "::error::1Password did not give the item $item: is it in the vault, with exactly this title?" >&2
  exit 1
}
jq -er '[.fields[]? | select(.type == "CONCEALED" and (.value // "") != "") | .value]
  | if length == 1 and (.[0] | test("\\s") | not) then .[0] else empty end' <<<"$json" || {
  echo "::error::The item $item needs exactly one password field with a value, without spaces or line breaks" >&2
  exit 1
}
