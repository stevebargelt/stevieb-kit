#!/usr/bin/env bash
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
. "$here/called-facts.sh"
facts="$(app_facts "${1:-.}")"
runner="$(fact "$facts" runner.default)"
echo "runner=$runner" >> "$GITHUB_OUTPUT"
echo "Runner: $runner" | tee -a "${GITHUB_STEP_SUMMARY:-/dev/null}"
