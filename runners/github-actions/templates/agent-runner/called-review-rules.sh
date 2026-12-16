#!/usr/bin/env bash
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
baseline="$here/../../coding-standards.md"
rules="$RUNNER_TEMP/rules"
app="$(mktemp "$RUNNER_TEMP/app-standards.XXXXXX")"
err="$(gh api -H "Accept: application/vnd.github.raw" \
  "repos/$REPO/contents/CODING_STANDARDS.md?ref=$(jq -rn --arg r "refs/heads/$BASE" '$r | @uri')" 2>&1 >"$app")" || {
  [[ "$err" == *"HTTP 404"* ]] || { echo "could not read CODING_STANDARDS.md from $BASE: $err" >&2; exit 1; }
  app=-
}
python3 -I "$here/called-standards.py" "$baseline" "$app" "$rules"
echo "Review rules: the Kit's baseline coding standards$([[ "$app" == - ]] || echo ", and $BASE's CODING_STANDARDS.md without its kit-baseline block")"
