#!/usr/bin/env bash
# not-reviewed.sh — agent-review.yml's failure when Claude did not review (CAUSE from
# agent-ran.sh is not `ran`): the run fails, so the pull request never looks reviewed, and says on
# it why and what happens next. A branch made before a runner update changed the workflow on the
# default branch runs the older copy, which the action refuses (Kit #103): for that cause
# (`behind`) it starts agent-update-branch, which merges the default branch in and adds
# agent-review, which runs the review again from the new copy. Once per head commit: the same head
# skipping again for being behind means the update did not land, so it asks the owner instead.
#
#   bash "$RUNNER_TEMP/after-agent/not-reviewed.sh"
#
# Read from the default branch on GitHub once the agent has run, not by review-rules.sh: it must
# still comment when review-rules.sh failed, which is when the base branch lacks the review's scripts.
# Environment: GH_TOKEN, REPO, PR, CAUSE, WHY, HEAD_SHA, DEFAULT_BRANCH, RUN_URL, UPDATE_URL, RUNNER_TEMP.
# Always exits 1. Tested by the Kit's runners/github-actions/bin/test-agent-ran.
# Installed by the Kit's runners/github-actions/bin/install-agent-action; change it there.

set -euo pipefail

why=${WHY:-The check that Claude ran did not finish, so Claude may not have run.}
# The cause is in the marker: only an earlier skip for being behind caps the dispatch.
marker="<!-- agent-review-skipped ${CAUSE:-unknown} $HEAD_SHA -->"
{
  echo "$marker"
  echo "## Not reviewed"; echo
  echo "This review run reviewed nothing: $why ($RUN_URL)"; echo
  case "${CAUSE:-}" in
    behind)
      tried=$(gh api "repos/$REPO/issues/$PR/comments" --paginate --jq '.[].body' | grep -cF "$marker" || true)
      mergeable=$(gh pr view "$PR" --repo "$REPO" --json mergeable --jq .mergeable || echo UNKNOWN)
      if (( tried > 0 )); then
        echo "Its branch was already sent for an update at this commit, and the review skipped again. Merge \`$DEFAULT_BRANCH\` into this branch yourself (\`gh pr update-branch $PR\`), then add the \`agent-review\` label."
      elif gh workflow run agent-update-branch.yml --repo "$REPO" --ref "$DEFAULT_BRANCH" -f pr="$PR" -f review=true; then
        echo "An agent is merging \`$DEFAULT_BRANCH\` into this branch ($UPDATE_URL), and then adds the \`agent-review\` label to review it again. Nothing to do unless that run comments here that it could not."
        if [[ "$mergeable" == CONFLICTING ]]; then
          echo; echo "This branch conflicts with \`$DEFAULT_BRANCH\`, so the agent has to resolve the conflicts first. If it cannot, it says so here: then resolve them yourself and add the \`agent-review\` label."
        fi
      else
        echo "The branch update could not be started. Merge \`$DEFAULT_BRANCH\` into this branch (\`gh pr update-branch $PR\`, or resolve its conflicts), then add the \`agent-review\` label."
      fi ;;
    changes-workflow)
      echo "Stage the workflow change as the whole file under \`.github/staged-workflows/\` instead (the merge installs it), then add the \`agent-review\` label." ;;
    *)
      echo "Add the \`agent-review\` label to run it again. If it ends the same way, read the run's log." ;;
  esac
} > "$RUNNER_TEMP/not-reviewed.md"
gh pr comment "$PR" --repo "$REPO" --body-file "$RUNNER_TEMP/not-reviewed.md"
echo "::error title=Not reviewed::$why"
exit 1
