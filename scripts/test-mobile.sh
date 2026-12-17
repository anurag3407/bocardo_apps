#!/usr/bin/env bash
# Run from an Expo app. Compile pure TypeScript tests with the project's pinned
# compiler; Node's own runner then resolves extensionless imports as CommonJS.
set -euo pipefail

tests=()
while IFS= read -r -d '' path; do
  tests+=("$path")
done < <(find src -type f -name '*.test.ts' -print0)
(( ${#tests[@]} > 0 )) || { echo 'No mobile tests discovered' >&2; exit 1; }

out=$(mktemp -d "${TMPDIR:-/tmp}/bocardo-unit.XXXXXXXX")
trap 'rm -rf -- "$out"' EXIT
node_modules/.bin/tsc --ignoreConfig --target es2022 --module node16 --moduleResolution node16 \
  --esModuleInterop --skipLibCheck --types node --outDir "$out" --rootDir src "${tests[@]}"
compiled=()
for path in "${tests[@]}"; do
  relative=${path#src/}
  compiled+=("$out/${relative%.ts}.js")
done
node --test "${compiled[@]}"
