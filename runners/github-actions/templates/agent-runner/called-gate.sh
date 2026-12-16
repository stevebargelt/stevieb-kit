#!/usr/bin/env bash
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
vars="$(mktemp "${RUNNER_TEMP:-/tmp}/vars.XXXXXX")"
printf '%s' "${VARS:-}" > "$vars"
visibility="$(tr '[:lower:]' '[:upper:]' <<<"${VISIBILITY:-}")"
facts="$(python3 -I "$here/app-facts.py" "${1:-.}" --visibility "$visibility" --vars "$vars")"
runner_fact() {
  python3 -I -c '
import json, sys
r = json.load(sys.stdin)["runner"]
if "unknown" in r:
    sys.exit("called-gate: the app facts cannot say which runner: " + r["unknown"])
v = r[sys.argv[1]]
v = "true" if v is True else (v or "")
if "\n" in v:
    sys.exit("called-gate: a runner fact holds a newline")
print(v)
' "$1" <<<"$facts"
}
MACOS_RUNNER="$(runner_fact macos)"
MACOS_PATHS="$(runner_fact macos_paths)"
MACOS_ALWAYS="$(runner_fact macos_always)"
export MACOS_RUNNER MACOS_PATHS MACOS_ALWAYS
exec "$here/agent-gate.sh"
