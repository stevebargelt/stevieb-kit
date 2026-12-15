#!/usr/bin/env bash
# update-wait-mention.sh — agent-update-branch.yml's job `mention`, before the update or the
# conflict agent takes the pull request's lock: while an agent-mention run for PR is queued or
# running (its run name, "@claude on #PR"), it waits, so the branch is not pushed to under a
# request (claude-code-action drops a request whose branch moved after it, Kit #138), and a
# queued update does not take the lock's one pending place from a queued mention. The wait is
# bounded (WAIT_SECONDS, default 1800): after it, or when the runs cannot be read, the update goes
# ahead with a warning. Always exits 0, but for a PR that is not a number.
#
#   .github/agent-runner/update-wait-mention.sh
#
# Environment: REPO, PR, GH_TOKEN (actions: read), WAIT_SECONDS, POLL_SECONDS (default 30).
# Installed by the Kit's runners/github-actions/bin/install-agent-action; change it there.

set -uo pipefail

[[ "${PR:-}" =~ ^[0-9]+$ ]] || { echo "::error::no pull request number: '${PR:-}'"; exit 1; }
title="@claude on #$PR"
deadline=$((SECONDS + ${WAIT_SECONDS:-1800}))
while :; do
  if ! open=$(gh api "repos/$REPO/actions/workflows/agent-mention.yml/runs?per_page=100" \
      --jq "[.workflow_runs[] | select(.status != \"completed\" and .display_title == \"$title\") | .html_url] | .[]"); then
    echo "::warning::could not read agent-mention's runs, so the update does not wait for one on #$PR"
    exit 0
  fi
  [[ -n "$open" ]] || { echo "No agent-mention run for #$PR is queued or running."; exit 0; }
  if (( SECONDS >= deadline )); then
    echo "::warning::an agent-mention run for #$PR is still queued or running after ${WAIT_SECONDS:-1800}s; updating anyway: $open"
    exit 0
  fi
  echo "Waiting for agent-mention on #$PR: $open"
  sleep "${POLL_SECONDS:-30}"
done
