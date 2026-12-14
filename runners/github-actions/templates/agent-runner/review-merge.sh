#!/usr/bin/env bash
# review-merge.sh — agent-review.yml's only merge ("Merge when nothing holds"): auto-merge on the
# head the holds were read on (HEAD_SHA, from review-enforce.sh), so the pull request merges itself
# when the required checks pass (at once when they already have). Never without the first review's
# own word that it is clean ($RUNNER_TEMP/first-review-clean), whatever handed it a head.
#
#   bash "$REVIEW_SCRIPTS/review-merge.sh"
#
# It runs with the Claude App's token, exchanged for the run's OIDC token as claude-code-action
# does, because only an App token's merge starts main's CI, the deploy and the release job; the
# built-in token's would start none. The token is revoked when the script ends. A failure adds
# needs-owner and comments why: it is the owner's to finish.
# Environment: REPO, PR, HEAD_SHA, RUN_URL, RUNNER_TEMP, GITHUB_STEP_SUMMARY, GH_TOKEN (for the
# failure's label and comment), ACTIONS_ID_TOKEN_REQUEST_URL and ACTIONS_ID_TOKEN_REQUEST_TOKEN
# (the job's id-token: write), GITHUB_API_URL. Exits 0 when auto-merge is on, else 1.
# Run from the folder the workflow read the review's scripts into after the reviews
# (review-rules.sh). Tested by the Kit's runners/github-actions/bin/test-holds.
# Installed by the Kit's runners/github-actions/bin/install-agent-action; change it there.

set -euo pipefail

if [[ "$(cat "$RUNNER_TEMP/first-review-clean" 2>/dev/null || true)" != clean ]]; then
  echo "::error title=Not merged::#$PR has no clean file from the first review"; exit 1
fi
app=""
revoke() { [[ -z "$app" ]] || curl -q -sS -X DELETE -H "Authorization: Bearer $app" -H "Accept: application/vnd.github+json" "${GITHUB_API_URL:-https://api.github.com}/installation/token" >/dev/null || true; }
trap revoke EXIT
oidc=$(curl -q -sSf -H "Authorization: bearer $ACTIONS_ID_TOKEN_REQUEST_TOKEN" "$ACTIONS_ID_TOKEN_REQUEST_URL&audience=claude-code-github-action" | jq -r '.value // empty') || oidc=""
[[ -z "$oidc" ]] || echo "::add-mask::$oidc"
[[ -z "$oidc" ]] || app=$(curl -q -sSf -X POST -H "Authorization: Bearer $oidc" https://api.anthropic.com/api/github/github-app-token-exchange | jq -r '.token // .app_token // empty') || app=""
[[ -z "$app" ]] || echo "::add-mask::$app"
if [[ -n "$app" ]] && GH_TOKEN=$app gh pr merge "$PR" --repo "$REPO" --auto --squash --match-head-commit "$HEAD_SHA"; then
  echo "Merge: auto-merge on for #$PR at $HEAD_SHA, by the workflow" | tee -a "$GITHUB_STEP_SUMMARY"
  exit 0
fi
why="turning on auto-merge failed"; [[ -n "$app" ]] || why="the Claude App's token could not be had"
echo "::error title=Not merged::Nothing holds #$PR, but $why"
echo "Merge: nothing holds #$PR, but $why" >> "$GITHUB_STEP_SUMMARY"
gh pr edit "$PR" --repo "$REPO" --add-label needs-owner >/dev/null || true
gh pr comment "$PR" --repo "$REPO" --body "Nothing holds this pull request, but $why ($RUN_URL). Merge it yourself once the checks pass, or add the \`agent-review\` label to run the review again." >/dev/null || true
exit 1
