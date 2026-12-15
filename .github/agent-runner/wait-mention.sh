#!/usr/bin/env bash

set -uo pipefail

[[ "${PR:-}" =~ ^[0-9]+$ ]] || { echo "::error::no pull request number: '${PR:-}'"; exit 1; }
title="@claude on #$PR"
deadline=$((SECONDS + ${WAIT_SECONDS:-5400}))
while :; do
  if ! open=$(gh api "repos/$REPO/actions/workflows/agent-mention.yml/runs?per_page=100" \
      --jq "[.workflow_runs[] | select(.status != \"completed\" and .display_title == \"$title\") | .html_url] | .[]"); then
    echo "::warning::could not read agent-mention's runs, so this run does not wait for one on #$PR"
    exit 0
  fi
  [[ -n "$open" ]] || { echo "No agent-mention run for #$PR is queued or running."; exit 0; }
  if (( SECONDS >= deadline )); then
    echo "::warning::an agent-mention run for #$PR is still queued or running after ${WAIT_SECONDS:-5400}s; going ahead anyway: $open"
    exit 0
  fi
  echo "Waiting for agent-mention on #$PR: $open"
  sleep "${POLL_SECONDS:-30}"
done
