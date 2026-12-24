#!/usr/bin/env bash
# Writes the stored secrets named in NAMES to one file that only the holder of the age key RECIPIENT can open.
# Prints names only, never a value. Usage: NAMES="A B" RECIPIENT=age1... .github/export-secrets.sh <output file>
set -euo pipefail
out=$1
if ! [[ "${RECIPIENT:-}" =~ ^age1[a-z0-9]{58}$ ]]; then
  echo "::error::recipient must be one age public key (age1 and 58 more characters)" >&2
  exit 1
fi
json='{}'
found=0
for name in $NAMES; do
  if ! [[ "$name" =~ ^[A-Z][A-Z0-9_]*$ ]]; then
    echo "::error::bad name in NAMES" >&2
    exit 1
  fi
  value=${!name:-}
  if [ -z "$value" ]; then
    echo "- $name: not set here, left out"
    continue
  fi
  json=$(name=$name value=$value jq -c '. + {(env.name): env.value}' <<<"$json")
  found=$((found + 1))
  echo "- $name: in the file"
done
if [ "$found" -eq 0 ]; then
  echo "::error::none of the names is set here" >&2
  exit 1
fi
age --encrypt --recipient "$RECIPIENT" --output "$out" <<<"$json"
echo "Wrote $found value(s), locked for $RECIPIENT."
