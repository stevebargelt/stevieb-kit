#!/usr/bin/env bash
# redact-token.sh — the Claude token the app was handed (the Kit's docs/adr/0007) must not leave
# the runner: when the transcript holds it, it is replaced with *** before the result check reads
# it or it is saved, and the job gets an error saying so. Run by the step "Keep the Claude token
# out of the transcript" after each Claude run, in a job with the Claude login on.
#
#   bash "$RUNNER_TEMP/claude-login/redact-token.sh"
#
# The login step reads it from the default branch on GitHub before it writes the token, so a
# token is only ever handed out with this script beside it. Environment: EXECUTION_FILE (the
# transcript), RUNNER_TEMP (the token is $RUNNER_TEMP/claude-login/token). With no token or no
# transcript it does nothing. Exits 0 unless it cannot rewrite the transcript.
# Tested by the Kit's runners/github-actions/bin/test-install-dry-run and bin/test-macos-runner.
# Installed by the Kit's runners/github-actions/bin/install-agent-action; change it there.

set -euo pipefail

f="$RUNNER_TEMP/claude-login/token"
[[ -s "$f" && -f "${EXECUTION_FILE:-}" ]] || exit 0
if grep -qF -f "$f" "$EXECUTION_FILE"; then
  python3 -c 'import sys; t = open(sys.argv[1]).read(); p = sys.argv[2]; s = open(p).read(); open(p, "w").write(s.replace(t, "***"))' "$f" "$EXECUTION_FILE"
  echo "::error::The transcript held the Claude token; it is replaced with *** before it is read or saved. Find what printed it."
else
  echo "Claude token: not in the transcript"
fi
