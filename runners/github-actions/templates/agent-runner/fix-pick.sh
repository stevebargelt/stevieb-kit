#!/usr/bin/env bash
set -euo pipefail

CAP=2
out() { echo "$1=$2" >> "$GITHUB_OUTPUT"; }

if [[ -n "${STATUS_CONTEXT:-}" ]]; then
  [[ "$HEAD_SHA" =~ ^[0-9a-f]{40}$ ]] || { echo "::error::sha must be a full commit SHA"; exit 1; }
  read -r CONCLUSION RUN_URL < <(gh api "repos/$REPO/commits/$HEAD_SHA/status" --jq \
    '[.statuses[] | select(.context == "'"$STATUS_CONTEXT"'")][0] // {} | "\(.state // "none") \(.target_url // "")"')
  WORKFLOW=$STATUS_CONTEXT
  out workflow "$WORKFLOW"
  out failed_run "$(sed -nE 's#.*/actions/runs/([0-9]+).*#\1#p' <<<"$RUN_URL")"
fi

[[ "$CONCLUSION" == failure ]] || { echo "$WORKFLOW ended $CONCLUSION on $HEAD_SHA: nothing to fix"; out action none; exit 0; }

pr=$(gh api "repos/$REPO/commits/$HEAD_SHA/pulls" --jq \
  '[.[] | select(.state == "open" and .user.login == "claude[bot]" and .head.sha == "'"$HEAD_SHA"'")][0].number // ""')
[[ -n "$pr" ]] || { echo "no open agent pull request has $HEAD_SHA as its head: nothing to fix"; out action none; exit 0; }
[[ -z "${STATUS_CONTEXT:-}" ]] || out branch "$(gh api "repos/$REPO/pulls/$pr" --jq .head.ref)"

markers=$(gh api "repos/$REPO/issues/$pr/comments?per_page=100" --paginate --jq \
  '.[] | .body | capture("<!-- agent-fix: (?<sha>[0-9a-f]{40}) -->") | .sha')
if grep -qx "$HEAD_SHA" <<<"$markers"; then
  echo "#$pr already had a fix run at $HEAD_SHA"; out action none; exit 0
fi
runs=$(grep -c . <<<"$markers" || true)

out pr "$pr"
if (( runs >= CAP )); then
  gh pr edit "$pr" --repo "$REPO" --add-label needs-owner >/dev/null
  gh pr comment "$pr" --repo "$REPO" --body "$WORKFLOW failed again at $HEAD_SHA after $CAP fix runs ($RUN_URL): it needs the owner."
  echo "#$pr: $CAP fix runs already; held for the owner"; out action hold; exit 0
fi

gh pr comment "$pr" --repo "$REPO" --body "<!-- agent-fix: $HEAD_SHA -->
Fix run $((runs + 1)) of $CAP: $WORKFLOW failed at $HEAD_SHA ($RUN_URL)."
echo "#$pr: fix run $((runs + 1)) of $CAP"; out action fix
