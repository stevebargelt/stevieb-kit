#!/usr/bin/env bash

set -uo pipefail

[[ "${NUMBER:-}" =~ ^[0-9]+$ ]] || { echo "::error::no pull request number: '${NUMBER:-}'"; exit 1; }
[[ "${GITHUB_RUN_NUMBER:-}" =~ ^[0-9]+$ ]] || { echo "::error::no run number: '${GITHUB_RUN_NUMBER:-}'"; exit 1; }
title="@claude on #$NUMBER"
limit=${WAIT_SECONDS:-18000}
deadline=$((SECONDS + limit))
earlier() {
  local s got
  open=""
  for s in requested queued waiting pending in_progress; do
    got=$(gh api "repos/$REPO/actions/workflows/agent-mention.yml/runs?status=$s&per_page=100" \
      --jq "[.workflow_runs[] | select(.display_title == \"$title\" and .run_number < $GITHUB_RUN_NUMBER) | .html_url] | .[]") || return 1
    open+=${got:+$got$'\n'}
  done
  open=${open%$'\n'}
}
while :; do
  if earlier; then
    [[ -n "$open" ]] || { echo "No earlier agent-mention run for #$NUMBER is queued or running."; exit 0; }
    echo "Waiting for the earlier agent-mention on #$NUMBER: $open"
  else
    open="not known"
    echo "::warning::could not read agent-mention's runs; reading them again"
  fi
  if (( SECONDS >= deadline )); then
    echo "::warning::an earlier agent-mention run for #$NUMBER is still queued or running after ${limit}s; queuing anyway: $open"
    exit 0
  fi
  sleep "${POLL_SECONDS:-60}"
done
