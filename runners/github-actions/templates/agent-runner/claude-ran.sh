#!/usr/bin/env bash
set -uo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
result="$(bash "$here/agent-ran.sh")"
printf '%s\n' "$result" | tee -a "$GITHUB_OUTPUT"
printf '%s\n' "$result" | sed -n "s/^why=/Claude did not run: /p" >> "${GITHUB_STEP_SUMMARY:-/dev/null}"
grep -qx "cause=ran" <<<"$result"
