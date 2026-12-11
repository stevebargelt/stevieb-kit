#!/usr/bin/env bash
# request-review.sh — starts agent-review on an open pull request, unless a review of it is
# already due: an agent-review run for its branch that is queued, waiting on the pull request's
# lock, or in progress.
#
#   .github/agent-runner/request-review.sh <pr>
#
# Run it with the Claude GitHub App's token (inside an agent run): a label added with the
# workflow's own token starts no workflow. An agent run calls it after it merges the default
# branch into a pull request, because GitHub runs no pull_request workflow while a pull request
# conflicts: a draft opened then never got its review, and a review that gave up on a conflict
# is not run again by anything else.
#
# Exits 0 when the review is requested or already due, or the pull request is closed;
# 2 on a usage error. Installed by the Kit's runners/github-actions/bin/install-agent-action.

set -euo pipefail

pr="${1:-}"
[[ "$pr" =~ ^[0-9]+$ ]] || { echo "usage: request-review.sh <pull request number>" >&2; exit 2; }
repo="${GITHUB_REPOSITORY:-$(gh repo view --json nameWithOwner --jq .nameWithOwner)}"
# How long to wait for a just-queued run to list its jobs.
poll="${REQUEST_REVIEW_POLL_SECONDS:-5}"

view=$(gh pr view "$pr" --repo "$repo" --json state,headRefName,labels)
state=$(jq -r .state <<<"$view")
branch=$(jq -r .headRefName <<<"$view")
if [[ "$state" != OPEN ]]; then echo "#$pr is $state: no review requested"; exit 0; fi

# A run whose pick job was skipped was started by some other label and reviews nothing.
# A run whose pick passed is due, whether its review job runs or waits on the pull request's
# lock (agent-pr-N, held at job level). A run that lists no jobs yet (just queued) counts as
# due once it still lists none after a short wait.
runs=$(gh api "repos/$repo/actions/workflows/agent-review.yml/runs?branch=$branch&per_page=30" \
  | jq -r --arg b "$branch" '.workflow_runs[] | select(.head_branch == $b and .status != "completed") | .id')
for id in $runs; do
  pick=""
  for _ in 1 2 3; do
    pick=$(gh api "repos/$repo/actions/runs/$id/jobs" | jq -r '[.jobs[] | select(.name == "pick")][0] | if . == null then "none" else .conclusion // "running" end')
    [[ "$pick" == none ]] || break
    sleep "$poll"
  done
  if [[ "$pick" != skipped ]]; then
    echo "#$pr: an agent-review run is already due (https://github.com/$repo/actions/runs/$id); no label added"
    exit 0
  fi
done

# Adding a label the pull request already has fires no event, so a stale one comes off first.
if jq -e '[.labels[].name] | index("agent-review")' <<<"$view" >/dev/null; then
  gh pr edit "$pr" --repo "$repo" --remove-label agent-review >/dev/null
fi
gh pr edit "$pr" --repo "$repo" --add-label agent-review >/dev/null
echo "#$pr: no agent-review run was due; added agent-review to start one"
