#!/usr/bin/env bash
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
. "$here/called-facts.sh"
facts="$(app_facts "${1:-.}")"
runner_env "$facts"
hold_paths="$(fact "$facts" hold_paths)"
tf_roots="$(fact "$facts" terraform_roots)"
runner="$("$here/pick-runner.sh" pr "$PR")"
{
  echo "runner=$runner"
  echo "hold_paths=$hold_paths"
  echo "tf_roots=$tf_roots"
  echo "facts=$(python3 -I -c 'import json, sys; print(json.dumps(json.load(sys.stdin), separators=(",", ":")))' <<<"$facts")"
} >> "$GITHUB_OUTPUT"
echo "Runner for #$PR: $runner" | tee -a "${GITHUB_STEP_SUMMARY:-/dev/null}"
