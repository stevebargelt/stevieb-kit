#!/usr/bin/env bash
set -euo pipefail

f="$RUNNER_TEMP/claude-login/token"
[[ -s "$f" && -f "${EXECUTION_FILE:-}" ]] || exit 0
if grep -qF -f "$f" "$EXECUTION_FILE"; then
  python3 -c 'import sys; t = open(sys.argv[1]).read(); p = sys.argv[2]; s = open(p).read(); open(p, "w").write(s.replace(t, "***"))' "$f" "$EXECUTION_FILE"
  echo "::error::The transcript held the Claude token; it is replaced with *** before it is read or saved. Find what printed it."
else
  echo "Claude token: not in the transcript"
fi
