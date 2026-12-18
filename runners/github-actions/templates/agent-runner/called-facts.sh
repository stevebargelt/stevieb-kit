#!/usr/bin/env bash

repo_visibility() {
  [[ -n "${VISIBILITY:-}" ]] || VISIBILITY="$(gh api "repos/$REPO" --jq .visibility)"
  [[ -n "$VISIBILITY" ]] || { echo "$1: the repository's visibility cannot be read" >&2; exit 1; }
  export VISIBILITY
}

app_facts() {
  local vars visibility
  vars="$(mktemp "${RUNNER_TEMP:-/tmp}/vars.XXXXXX")"
  printf '%s' "${VARS:-}" > "$vars"
  visibility="$(tr '[:lower:]' '[:upper:]' <<<"${VISIBILITY:-}")"
  python3 -I "$(dirname "${BASH_SOURCE[0]}")/app-facts.py" "${1:-.}" --visibility "$visibility" --vars "$vars"
}

fact() {
  python3 -I -c '
import json, sys
v = json.load(sys.stdin)
for key in sys.argv[1].split("."):
    if isinstance(v, dict) and set(v) == {"unknown"}:
        break
    v = v[key]
if isinstance(v, dict) and set(v) == {"unknown"}:
    sys.exit("the app facts cannot say " + sys.argv[1] + ": " + v["unknown"])
if isinstance(v, list):
    v = " ".join(v)
v = "true" if v is True else (v or "")
if "\n" in v or "\r" in v:
    sys.exit("the app fact " + sys.argv[1] + " holds a newline")
print(v)
' "$2" <<<"$1"
}

runner_env() {
  MACOS_RUNNER="$(fact "$1" runner.macos)"
  MACOS_PATHS="$(fact "$1" runner.macos_paths)"
  MACOS_ALWAYS="$(fact "$1" runner.macos_always)"
  export MACOS_RUNNER MACOS_PATHS MACOS_ALWAYS
}
