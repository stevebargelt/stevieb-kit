#!/usr/bin/env bash
set -euo pipefail

here=${1:-$RUNNER_TEMP}
tpl="$(cd "$(dirname "$0")" && pwd)"
kit="$(cd "$tpl/../../../.." && pwd)"

mkdir -p "$here/rules"
cp "$tpl/holds.py" "$here/holds.py"
for s in review-base-docs.sh review-hold.sh review-start.sh review-fixes.sh review-skill.sh review-result.sh review-enforce.sh review-no-merge.sh review-merge.sh; do
  cp "$tpl/$s" "$here/$s"
done
cp "$kit/runners/github-actions/coding-standards.md" "$here/rules/coding-standards.md"

app="$here/rules/CODING_STANDARDS.md"
if ! err=$(gh api -H "Accept: application/vnd.github.raw" \
    "repos/$REPO/contents/CODING_STANDARDS.md?ref=$(jq -rn --arg r "refs/heads/$BASE" '$r | @uri')" 2>&1 >"$app.base"); then
  rm -f "$app.base"
  [[ "$err" == *"HTTP 404"* ]] || { echo "could not read CODING_STANDARDS.md from $BASE: $err" >&2; exit 1; }
  exit 0
fi

markers=$(awk '{ l = $0; sub(/\r$/, "", l) }
  in_b && l == "<!-- kit-baseline:end -->" { done = 1; in_b = 0; next }
  !done && !in_b && index(l, "<!-- kit-baseline:begin") == 1 { in_b = 1 }
  END { print (done ? "managed" : in_b ? "broken" : "none") }' "$app.base")
if [[ "$markers" == managed ]]; then
  awk '{ l = $0; sub(/\r$/, "", l) }
    after { print; next }
    in_b { if (l == "<!-- kit-baseline:end -->") after = 1; next }
    index(l, "<!-- kit-baseline:begin") == 1 { in_b = 1; next }
    { print }' "$app.base" > "$app"
else
  [[ "$markers" == none ]] || echo "::warning::CODING_STANDARDS.md has a kit-baseline:begin marker and no kit-baseline:end after it: the review reads the whole file. Run setup-kit standards to repair it." >&2
  cp "$app.base" "$app"
fi
rm -f "$app.base"
grep -q '[^[:space:]]' "$app" || rm -f "$app"
