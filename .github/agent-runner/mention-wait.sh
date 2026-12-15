#!/usr/bin/env bash

set -uo pipefail

[[ "${NUMBER:-}" =~ ^[0-9]+$ ]] || { echo "::error::no pull request number: '${NUMBER:-}'"; exit 1; }
[[ "${GITHUB_RUN_NUMBER:-}" =~ ^[0-9]+$ ]] || { echo "::error::no run number: '${GITHUB_RUN_NUMBER:-}'"; exit 1; }
title="@claude on #$NUMBER"
deadline=$((SECONDS + ${WAIT_SECONDS:-18000}))
while :; do
  if open=$(gh api "repos/$REPO/actions/workflows/agent-mention.yml/runs?per_page=100" \
      --jq "[.workflow_runs[] | select(.status != \"completed\" and .display_title == \"$title\" and .run_number < $GITHUB_RUN_NUMBER) | .html_url] | .[]"); then
    [[ -n "$open" ]] || { echo "No earlier agent-mention run for #$NUMBER is queued or running."; exit 0; }
    echo "Waiting for the earlier agent-mention on #$NUMBER: $open"
  else
    open="not known"
    echo "::warning::could not read agent-mention's runs; reading them again"
  fi
  if (( SECONDS >= deadline )); then
    echo "::warning::an earlier agent-mention run for #$NUMBER is still queued or running after ${WAIT_SECONDS:-18000}s; queuing anyway: $open"
    exit 0
  fi
  sleep "${POLL_SECONDS:-30}"
done
