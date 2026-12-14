#!/usr/bin/env bash
# agent-release.sh — agent.yml's release: issue CLOSED was closed as completed, so start the agent
# on each open ready-for-agent issue it was blocking (GitHub's blocking links, or a "Blocked by:
# #CLOSED" line in the issue's body, read by dependencies.sh). Each started run re-checks its other
# blockers in the gate. When those issues cannot be read it starts none, and starts this workflow
# again with release=CLOSED and attempt=ATTEMPT+1, which waits RETRY_DELAY seconds (default 120)
# before it reads. After the last of MAX_ATTEMPTS (default 3) it comments on CLOSED saying how to
# start them, and exits 1.
#
#   .github/agent-runner/agent-release.sh
#
# Environment: REPO, CLOSED, DEFAULT_BRANCH, RUN_URL, ATTEMPT (default 1).
# Installed by the Kit's runners/github-actions/bin/install-agent-action; change it there.

set -euo pipefail

attempt="${ATTEMPT:-1}" max="${MAX_ATTEMPTS:-3}"
[[ "$attempt" =~ ^[0-9]+$ ]] || attempt=1
(( attempt > 1 )) && sleep "${RETRY_DELAY:-120}"
# A failed read starts nothing, and is tried again rather than leave the issues it blocks waiting.
blocked=$("$(dirname "$0")/dependencies.sh" blocking "$CLOSED") || {
  if (( attempt < max )); then
    echo "#$CLOSED closed, but the issues it blocks could not be read (above): none were started. Try $((attempt + 1)) of $max started."
    gh workflow run agent.yml --repo "$REPO" --ref "$DEFAULT_BRANCH" -f release="$CLOSED" -f attempt="$((attempt + 1))"
    exit 0
  fi
  gh issue comment "$CLOSED" --repo "$REPO" --body "Closing this should have started the agent on the issues it blocks, but they could not be read at $(date -u '+%Y-%m-%d %H:%M UTC'), on the last of $max tries (its log, $RUN_URL, says which read failed): none were started. When GitHub answers again, run \`gh workflow run agent.yml -f release=$CLOSED\` to start them." >/dev/null
  echo "::error::#$CLOSED closed, but the issues it blocks could not be read on the last of $max tries: none were started"
  exit 1
}
for n in $blocked; do
  labels=$(gh api "repos/$REPO/issues/$n" --jq 'select(.state=="open") | [.labels[].name] | join(",")')
  if [[ ",$labels," == *",ready-for-agent,"* ]]; then
    echo "#$CLOSED closed: starting the agent on #$n (it re-checks its other blockers)"
    gh workflow run agent.yml --repo "$REPO" --ref "$DEFAULT_BRANCH" -f issue="$n"
  fi
done
