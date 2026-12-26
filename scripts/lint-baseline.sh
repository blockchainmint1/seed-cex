#!/usr/bin/env bash
# The lint baseline (audit SEEDS-013). See docs/lint-baseline.md.
#
#   scripts/lint-baseline.sh                  the whole repository: formatting counted apart from everything else
#   scripts/lint-baseline.sh compare [ref]    everything except formatting, on the TypeScript files changed
#                                             since ref (default origin/main), before and after
#
# "compare" must be run after the last edit of a change. It exits 1 when the change adds a
# diagnostic (a file, rule and message that the other side does not have).
set -euo pipefail
cd "$(dirname "$0")/.."
tmp=$(mktemp -d)
trap 'git worktree remove --force "$tmp/base" >/dev/null 2>&1 || true; rm -rf "$tmp"' EXIT

if [ "${1:-}" = "compare" ]; then
  ref=${2:-origin/main}
  { git diff --name-only "$ref"; git ls-files --others --exclude-standard; } | grep -E '\.(ts|tsx)$' | sort -u > "$tmp/changed"
  git worktree add -q --detach "$tmp/base" "$ref"
  ln -s "$PWD/node_modules" "$tmp/base/node_modules"
  for side in base here; do
    dir=$PWD; [ "$side" = base ] && dir="$tmp/base"
    ( cd "$dir"; while read -r f; do [ -f "$f" ] && echo "$f"; done < "$tmp/changed" | xargs -r bunx eslint --rule 'prettier/prettier: off' -f json > "$tmp/$side.json" ) || true
  done
  bun scripts/lint-summary.ts compare "$tmp/base.json" "$tmp/base" "$tmp/here.json" "$PWD"
else
  bunx eslint . -f json > "$tmp/all.json" || true
  bun scripts/lint-summary.ts all "$tmp/all.json" "$PWD"
fi
