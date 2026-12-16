#!/usr/bin/env bash
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
. "$here/called-facts.sh"
which="${1:-default}"
case "$which" in
  default|doctor) ;;
  *) echo "usage: called-runner.sh [default|doctor]" >&2; exit 2 ;;
esac
facts="$(app_facts .)"
runner="$(fact "$facts" "runner.$which")"
echo "runner=$runner" >> "$GITHUB_OUTPUT"
echo "Runner: $runner" | tee -a "${GITHUB_STEP_SUMMARY:-/dev/null}"
