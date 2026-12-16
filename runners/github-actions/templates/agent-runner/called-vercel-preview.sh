#!/usr/bin/env bash
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"

web() {
  python3 -I "$here/app-facts.py" . | python3 -I -c '
import json, sys
v = json.load(sys.stdin)["vercel"]
if not isinstance(v, dict):
    sys.exit("the app facts find no vercel.json on the default branch")
node = v["node"]
out = ["dir=" + v["dir"], "node_version_file=" + node["file"] if "file" in node else "node_version=" + str(node["value"])]
if any("\n" in l or "\r" in l for l in out):
    sys.exit("a Vercel fact holds a newline")
print("\n".join(out))
' > "$RUNNER_TEMP/web.out"
  tee -a "$GITHUB_OUTPUT" < "$RUNNER_TEMP/web.out"
}

cli() {
  npm install --global vercel@latest
}

build() {
  if [[ -z "${DIR:-}" || "$DIR" == /* || "/$DIR/" == */../* ]]; then
    echo "::error::the web app's folder is not a folder of the checkout: ${DIR:-none}"; exit 1
  fi
  mkdir -p "$DIR/.vercel"
  cp -a "$RUNNER_TEMP/vercel-settings/." "$DIR/.vercel/"
  (cd "$DIR" && vercel build)
  rm -rf "$RUNNER_TEMP/vercel-build"
  cp -a "$DIR/.vercel/output" "$RUNNER_TEMP/vercel-build"
}

clean() {
  local id
  for id in $(gh api "repos/$REPO/actions/runs/$RUN/artifacts" --jq '.artifacts[].id'); do
    gh api -X DELETE "repos/$REPO/actions/artifacts/$id"
  done
}

case "${1:-}" in
  web|cli|build|clean) "$1" ;;
  *) echo "usage: called-vercel-preview.sh web|cli|build|clean" >&2; exit 2 ;;
esac
