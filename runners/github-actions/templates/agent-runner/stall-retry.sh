#!/usr/bin/env bash
set -euo pipefail
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
case "${EVENT:-}" in
  issues) args=(--issue "${ISSUE:?}") ;;
  check_suite) args=(--sha "${SHA:?}") ;;
  schedule|workflow_dispatch) args=(--sweep) ;;
  *) echo "stall-retry.sh: no retry for the event '${EVENT:-}'" >&2; exit 2 ;;
esac
prs=$(python3 -I "$here/review-stall.py" due "${args[@]}")
[[ -n "$prs" ]] || { echo "No stalled draft is due a review" | tee -a "${GITHUB_STEP_SUMMARY:-/dev/null}"; exit 0; }
if [[ -z "${REVIEW_TOKEN:-}" ]]; then
  echo "::error title=No review token::WORKFLOW_INSTALL_TOKEN is not set, and a label added with the workflow's own token starts no review: $(paste -sd, - <<<"$prs") wait"
  exit 1
fi
failed=0
for pr in $prs; do
  if GH_TOKEN="$REVIEW_TOKEN" "$here/request-review.sh" "$pr"; then
    echo "#$pr: review requested again" | tee -a "${GITHUB_STEP_SUMMARY:-/dev/null}"
  else
    echo "::warning title=Review not requested::#$pr"; failed=1
  fi
done
exit "$failed"
