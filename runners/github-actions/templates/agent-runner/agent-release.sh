#!/usr/bin/env bash
# agent-release.sh — agent.yml's release: issue CLOSED was closed as completed, so start the agent
# on each open ready-for-agent issue it was blocking (dependencies.sh blocking). Each started run
# re-checks its other blockers in the gate.
#
#   .github/agent-runner/agent-release.sh
#
# Environment: REPO, CLOSED, DEFAULT_BRANCH, RUN_URL, ATTEMPT.
# Installed by the Kit's runners/github-actions/bin/install-agent-action; change it there.

set -euo pipefail

attempt="${ATTEMPT:-1}" max="${MAX_ATTEMPTS:-3}"
[[ "$attempt" =~ ^[0-9]+$ ]] || attempt=1
(( attempt > 1 )) && sleep "${RETRY_DELAY:-120}"
blocked=$("$(dirname "$0")/dependencies.sh" blocking "$CLOSED") || {
  last="on the last of $max tries"
  if (( attempt < max )); then
    if gh workflow run agent.yml --repo "$REPO" --ref "$DEFAULT_BRANCH" -f release="$CLOSED" -f attempt="$((attempt + 1))"; then
      echo "#$CLOSED closed, but the issues it blocks could not be read (above): none were started. Try $((attempt + 1)) of $max started."
      exit 0
    fi
    last="on try $attempt of $max, and try $((attempt + 1)) could not be started"
  fi
  gh issue comment "$CLOSED" --repo "$REPO" --body "Closing this should have started the agent on the issues it blocks, but they could not be read at $(date -u '+%Y-%m-%d %H:%M UTC'), $last (its log, $RUN_URL, says which read failed): none were started. When GitHub answers again, run \`gh workflow run agent.yml -f release=$CLOSED\` to start them." >/dev/null
  echo "::error::#$CLOSED closed, but the issues it blocks could not be read $last: none were started"
  exit 1
}
for n in $blocked; do
  echo "#$CLOSED closed: starting the agent on #$n (it re-checks its other blockers)"
  gh workflow run agent.yml --repo "$REPO" --ref "$DEFAULT_BRANCH" -f issue="$n"
done
