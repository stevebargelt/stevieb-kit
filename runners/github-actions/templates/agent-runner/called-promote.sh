#!/usr/bin/env bash
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"

dev() {
  local wf
  wf="$(python3 -I "$here/app-facts.py" . | python3 -I -c '
import json, sys
wf = json.load(sys.stdin)["dev_deploy_workflow"] or ""
if "\n" in wf or "\r" in wf:
    sys.exit("the dev deploy workflow name holds a newline")
print(wf)
')"
  [[ -n "$wf" ]] || { echo "::error::the app facts find no dev deploy workflow on the default branch"; exit 1; }
  DEPLOY_WF="$wf" exec bash "$here/promote.sh" dev
}

case "${1:-}" in
  dev) dev ;;
  thaw) exec python3 "$here/promote.py" thaw < "$RUNNER_TEMP/state.json" ;;
  tell) GH_TOKEN="${INSTALL_TOKEN:-}" exec bash "$here/promote.sh" tell ;;
  *) echo "usage: called-promote.sh dev|thaw|tell" >&2; exit 2 ;;
esac
