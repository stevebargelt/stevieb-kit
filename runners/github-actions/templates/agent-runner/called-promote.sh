#!/usr/bin/env bash
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"

case "${1:-}" in
  thaw) exec python3 "$here/promote.py" thaw < "$RUNNER_TEMP/state.json" ;;
  tell) GH_TOKEN="${INSTALL_TOKEN:-}" exec bash "$here/promote.sh" tell ;;
  *) echo "usage: called-promote.sh thaw|tell" >&2; exit 2 ;;
esac
