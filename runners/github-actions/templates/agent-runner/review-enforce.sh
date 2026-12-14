#!/usr/bin/env bash
# review-enforce.sh — the same hold rules (review-hold.sh), on the body as the review left it.
# When one applies: turn auto-merge off if the agent turned it on, and hand a ready pull request
# to the owner with a comment that repeats the owner's steps, so the notification has them.
#
#   bash "$RUNNER_TEMP/review-enforce.sh"      as the step "Enforce the holds"
#
# Reads PR, REPO and SECOND_OUTCOME, and what review-hold.sh reads.
#
# agent-review.yml runs the base branch's copy, which review-rules.sh puts in RUNNER_TEMP, so a
# pull request cannot change the script that reviews it. After a reviewer stops, it runs a copy
# read again into a new folder, so the reviewer cannot rewrite it in RUNNER_TEMP. (The read uses
# the checkout's git, which the reviewer could also change: issue #203.)
# Installed beside the other runner scripts by the Kit's
# runners/github-actions/bin/install-agent-action; change the template there.
# Tested by the Kit's runners/github-actions/bin/test-install-workflows.

set -euo pipefail
# The folder this copy was read into: its sibling scripts and holds.py are the ones read with it.
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
[[ "$(gh pr view "$PR" --repo "$REPO" --json state --jq .state)" == OPEN ]] || exit 0
# A review that skipped the code-review skill holds it, and has its own comment already;
# the other holds still count, and still get theirs.
skipped=$(cat "$RUNNER_TEMP/skill-skipped" 2>/dev/null || true)
held=$(bash "$here/review-hold.sh")
reason=$held
if [[ -n "$skipped" ]]; then reason="the review skipped the code-review skill ($skipped)${held:+; $held}"; fi
view=$(gh pr view "$PR" --repo "$REPO" --json autoMergeRequest,isDraft)
auto=$(jq '.autoMergeRequest != null' <<<"$view"); draft=$(jq .isDraft <<<"$view")
echo "Auto-merge after review: ${reason:-allowed} (auto-merge on: $auto; decided by the $(cat "$RUNNER_TEMP/rule.txt" 2>/dev/null || echo 'unknown rule'))" | tee -a "$GITHUB_STEP_SUMMARY"
[[ -n "$reason" ]] || exit 0
note=""
if [[ "$auto" == true ]]; then gh pr merge "$PR" --repo "$REPO" --disable-auto; note=" (Auto-merge turned back off.)"; fi
[[ "$draft" == false ]] || exit 0
gh pr edit "$PR" --repo "$REPO" --add-label needs-owner
# The implementing agent wrote its Owner section before any hold, so a held pull
# request can still say it merges itself. Say what is true instead.
body=$(gh pr view "$PR" --repo "$REPO" --json body --jq '.body // ""')
fixed=$(REASON="$reason" perl -pe 's/^Nothing, merges itself when green\.?.*$/Held for the owner: $ENV{REASON}. Read it, then merge it yourself./' <<<"$body")
if [[ "$fixed" != "$body" ]]; then
  printf '%s\n' "$fixed" > "$RUNNER_TEMP/body.md"
  gh pr edit "$PR" --repo "$REPO" --body-file "$RUNNER_TEMP/body.md"
fi
[[ -z "$skipped" || -n "$held" ]] || exit 0
{
  echo "## 🙋 Needs the owner before merging"; echo
  echo "Why: $reason.$note"
  if grep -qE '\w' "$RUNNER_TEMP/owner-steps.md"; then echo; cat "$RUNNER_TEMP/owner-steps.md"; fi
} > "$RUNNER_TEMP/hold.md"
gh pr comment "$PR" --repo "$REPO" --body-file "$RUNNER_TEMP/hold.md"
