#!/usr/bin/env bash
set -euo pipefail

here=${1:-$RUNNER_TEMP}
tpl="$(cd "$(dirname "$0")" && pwd)"

mkdir -p "$here/rules"
cp "$tpl/holds.py" "$here/holds.py"
for s in "$tpl"/review-*.sh; do
  [[ "${s##*/}" == review-rules.sh ]] || cp "$s" "$here/${s##*/}"
done
cp "$tpl/../../coding-standards.md" "$here/rules/coding-standards.md"

app="$here/rules/CODING_STANDARDS.md"
fetched=$(mktemp)
trap 'rm -f "$fetched"' EXIT
if ! err=$(gh api -H "Accept: application/vnd.github.raw" \
    "repos/$REPO/contents/CODING_STANDARDS.md?ref=$(jq -rn --arg r "refs/heads/$BASE" '$r | @uri')" 2>&1 >"$fetched"); then
  [[ "$err" == *"HTTP 404"* ]] || { echo "could not read CODING_STANDARDS.md from $BASE: $err" >&2; exit 1; }
  exit 0
fi

markers=$(awk '{ l = $0; sub(/\r$/, "", l) }
  in_b && l == "<!-- kit-baseline:end -->" { done = 1; in_b = 0; next }
  !done && !in_b && index(l, "<!-- kit-baseline:begin") == 1 { in_b = 1 }
  END { print (done ? "managed" : in_b ? "broken" : "none") }' "$fetched")
if [[ "$markers" == managed ]]; then
  awk '{ l = $0; sub(/\r$/, "", l) }
    after { print; next }
    in_b { if (l == "<!-- kit-baseline:end -->") after = 1; next }
    index(l, "<!-- kit-baseline:begin") == 1 { in_b = 1; next }
    { print }' "$fetched" > "$app"
else
  [[ "$markers" == none ]] || echo "::warning::CODING_STANDARDS.md has a kit-baseline:begin marker and no kit-baseline:end after it: the review reads the whole file. Run setup-kit standards to repair it." >&2
  cp "$fetched" "$app"
fi
grep -q '[^[:space:]]' "$app" || rm -f "$app"
