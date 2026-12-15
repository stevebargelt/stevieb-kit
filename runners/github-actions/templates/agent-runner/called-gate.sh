#!/usr/bin/env bash
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
vars="$(mktemp "${RUNNER_TEMP:-/tmp}/vars.XXXXXX")"
printf '%s' "${VARS:-}" > "$vars"
visibility="$(tr '[:lower:]' '[:upper:]' <<<"${VISIBILITY:-}")"
facts="$(python3 -I "$here/app-facts.py" "${1:-.}" --visibility "$visibility" --vars "$vars")"
runner="$(mktemp "${RUNNER_TEMP:-/tmp}/runner.XXXXXX")"
python3 -I -c '
import json, sys
r = json.load(sys.stdin)["runner"]
if not isinstance(r, dict) or "unknown" in r:
    sys.exit("called-gate: the app facts cannot say which runner: " + str((r or {}).get("unknown")))
for v in (r["macos"] or "", r["macos_paths"] or "", "true" if r["macos_always"] is True else ""):
    if "\n" in v:
        sys.exit("called-gate: a runner fact holds a newline")
    print(v)
' <<<"$facts" > "$runner"
{ read -r MACOS_RUNNER; read -r MACOS_PATHS; read -r MACOS_ALWAYS; } < "$runner"
export MACOS_RUNNER MACOS_PATHS MACOS_ALWAYS
exec "$here/agent-gate.sh"
