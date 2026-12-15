#!/usr/bin/env bash
# mention-not-run.sh — agent-mention.yml's failure when Claude did not answer an @claude (CAUSE from
# agent-ran.sh is not `ran`): it comments where it was asked, saying why and the way on, and fails.
# A review on a pull request whose branch predates a change to the workflow on the default branch
# runs the older copy, which the action refuses (Kit #103): it starts agent-update-branch for PR,
# and asking again once that merge is pushed works. A comment in a pull request's conversation is
# an issue_comment, which runs the default branch's copy, so no PR is named for it: merging its
# branch would not help, and asking again does.
#
#   bash "$RUNNER_TEMP/agent-runner/mention-not-run.sh"
#
# Environment: REPO, NUMBER (the issue or pull request asked on), PR (empty for an issue_comment), CAUSE, WHY,
# DEFAULT_BRANCH, RUN_URL, UPDATE_URL, RUNNER_TEMP, REQUEST_URL, TRIGGER_AT (the request's link and time),
# STARTED_AT (when the action started: a push after it may be Claude's own). Always exits 1.
# Installed by the Kit's runners/github-actions/bin/install-agent-action; change it there.

set -euo pipefail

why=${WHY:-The check that Claude ran did not finish, so Claude may not have run.}
stamp='^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z$'
cause=${CAUSE:-}
moved_at() {
  local head ref t
  head=$(gh pr view "$NUMBER" --repo "$REPO" --json headRefName,isCrossRepository \
    --jq 'select(.isCrossRepository | not) | .headRefName' 2>/dev/null) && [[ -n "$head" ]] || return 1
  ref=$(jq -rn --arg r "refs/heads/$head" '$r | @uri')
  while read -r t; do
    [[ "$t" =~ $stamp && ! "$t" < "$TRIGGER_AT" && "$t" < "$STARTED_AT" ]] && { echo "$t"; return 0; }
  done < <(gh api "repos/$REPO/activity?ref=$ref&per_page=100" \
    --jq '.[] | select(.activity_type == "push" or .activity_type == "force_push") | .timestamp' 2>/dev/null)
  return 1
}
if [[ "$cause" == no-result && "${TRIGGER_AT:-}" =~ $stamp && "${STARTED_AT:-}" =~ $stamp ]] && pushed=$(moved_at); then
  cause=moved
  why="this pull request's branch was pushed to at $pushed, after this request at $TRIGGER_AT and before Claude started at $STARTED_AT, and claude-code-action runs only on the version a request saw."
fi
{
  echo "Claude did not answer this request (${REQUEST_URL:-not known}): $why ($RUN_URL)"; echo
  case "$cause" in
    moved)
      echo "Ask again: the next run sees the new head." ;;
    behind)
      if [[ -z "${PR:-}" ]]; then
        echo "Ask again: the next run uses \`$DEFAULT_BRANCH\`'s copy."
      elif gh workflow run agent-update-branch.yml --repo "$REPO" --ref "$DEFAULT_BRANCH" -f pr="$PR"; then
        echo "An agent is merging \`$DEFAULT_BRANCH\` into this branch ($UPDATE_URL). Ask again once that merge is pushed. If the branch conflicts and the agent cannot resolve it, it says so here."
      else
        echo "Merge \`$DEFAULT_BRANCH\` into this branch (\`gh pr update-branch $PR\`, or resolve its conflicts), then ask again."
      fi ;;
    changes-workflow)
      echo "This pull request changes the workflow itself. Stage the change as the whole file under \`.github/staged-workflows/\` instead (the merge installs it), then ask again." ;;
    *)
      echo "Ask again. If it ends the same way, read the run's log." ;;
  esac
} > "$RUNNER_TEMP/not-run.md"
gh issue comment "$NUMBER" --repo "$REPO" --body-file "$RUNNER_TEMP/not-run.md"
echo "::error title=Claude did not run::$why"
exit 1
