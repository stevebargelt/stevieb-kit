#!/usr/bin/env bash
# agent-gate.sh — agent.yml's gate: is this issue ready for the agent? Open, labelled
# ready-for-agent, not ready-for-human, no open blocker (GitHub's blocked-by links and any
# "Blocked by: #n" line in its body, read by dependencies.sh), and no open pull request already
# closing it. When it is, picks the runner (pick-runner.sh), labels the issue agent-working and
# comments the run's link.
#
#   .github/agent-runner/agent-gate.sh
#
# Blockers that cannot be read (dependencies.sh fails: an error or a hung read, 3 tries each) are
# never "nothing blocks it". The gate comments on the issue and starts this workflow again for it
# with attempt=ATTEMPT+1, which waits RETRY_DELAY seconds (default 120) before it reads. After
# the last of MAX_ATTEMPTS (default 3) the issue gets ready-for-human in place of
# ready-for-agent, which pulse shows as stuck, and a comment saying what to do. A blocker that
# answers 404 (another repository's, without access) holds the issue, and a comment names it.
#
# Environment: REPO, ISSUE, RUN_URL, DEFAULT_BRANCH, ATTEMPT (default 1), GITHUB_OUTPUT,
# GITHUB_STEP_SUMMARY, and pick-runner.sh's. Writes issue=, ready=true|false and, when ready,
# runner= to $GITHUB_OUTPUT. Exits 0 whether or not the issue is ready; 1 when ISSUE is not a
# number or its blockers could not be read on the last try.
# Installed by the Kit's runners/github-actions/bin/install-agent-action; change it there.

set -euo pipefail

[[ "${ISSUE:-}" =~ ^[0-9]+$ ]] || { echo "::error::issue must be a number"; exit 1; }
echo "issue=$ISSUE" >> "$GITHUB_OUTPUT"
attempt="${ATTEMPT:-1}" max="${MAX_ATTEMPTS:-3}"
[[ "$attempt" =~ ^[0-9]+$ ]] || attempt=1
# A retry: give whatever failed time to come back before reading again.
(( attempt > 1 )) && sleep "${RETRY_DELAY:-120}"
skip() { echo "Not starting #$ISSUE: $1" | tee -a "$GITHUB_STEP_SUMMARY"; echo "ready=false" >> "$GITHUB_OUTPUT"; exit 0; }

read -r state labels < <(gh api "repos/$REPO/issues/$ISSUE" --jq '"\(.state) ,\([.labels[].name]|join(",")),"')
# Runs for one issue never overlap (concurrency group), so an agent-working label
# seen here was left by a run that died before its result step.
if [[ "$labels" == *",agent-working,"* ]]; then
  gh issue edit "$ISSUE" --repo "$REPO" --remove-label agent-working >/dev/null
fi
[[ "$state" == open ]] || skip "it is $state"
[[ "$labels" == *",ready-for-agent,"* ]] || skip "it is not labelled ready-for-agent"
[[ "$labels" != *",ready-for-human,"* ]] || skip "it is labelled ready-for-human"

# A failed read is never "nothing blocks it": the issue is told, and the read is tried again.
open=$("$(dirname "$0")/dependencies.sh" open-blockers "$ISSUE") || {
  now=$(date -u '+%Y-%m-%d %H:%M UTC')
  if (( attempt < max )); then
    gh issue comment "$ISSUE" --repo "$REPO" --body "The agent did not start: this issue's blockers could not be read at $now (try $attempt of $max, $RUN_URL). It tries again by itself in a few minutes." >/dev/null
    gh workflow run agent.yml --repo "$REPO" --ref "$DEFAULT_BRANCH" -f issue="$ISSUE" -f attempt="$((attempt + 1))"
    skip "its blockers could not be read (the log says which read failed): try $((attempt + 1)) of $max started"
  fi
  gh issue edit "$ISSUE" --repo "$REPO" --remove-label ready-for-agent --add-label ready-for-human >/dev/null
  gh issue comment "$ISSUE" --repo "$REPO" --body "The agent did not start: this issue's blockers could not be read at $now, on the last of $max tries ($RUN_URL says which read failed). It is now ready-for-human. When GitHub answers again, take ready-for-human off and add ready-for-agent to start it." >/dev/null
  echo "Not starting #$ISSUE: its blockers could not be read on the last of $max tries: now ready-for-human" | tee -a "$GITHUB_STEP_SUMMARY"
  echo "ready=false" >> "$GITHUB_OUTPUT"
  echo "::error::could not read #$ISSUE's blockers"
  exit 1
}
if [[ "$open" == *"(unreadable)"* ]]; then
  gh issue comment "$ISSUE" --repo "$REPO" --body "The agent did not start: $(grep -F '(unreadable)' <<<"$open" | sed 's/(unreadable)$//' | paste -sd ' ' -) blocks this issue, and this repository's token cannot read it (no access, or not found). Close the blocker as completed, or remove it from the Blocked by line, then add ready-for-agent again." >/dev/null
fi
[[ -z "$open" ]] || skip "blocked by $(paste -sd ' ' - <<<"$open")"

# Not --search: the search index lags new pull requests by seconds to minutes.
pr=$(gh pr list --repo "$REPO" --state open --limit 200 --json number,body \
  --jq "[.[] | select(.body // \"\" | test(\"(?i)\\\\b(close[sd]?|fix(e[sd])?|resolve[sd]?) #$ISSUE\\\\b\"))][0].number // empty")
[[ -z "$pr" ]] || skip "pull request #$pr already closes it"
echo "#$ISSUE is ready" | tee -a "$GITHUB_STEP_SUMMARY"
echo "ready=true" >> "$GITHUB_OUTPUT"
runner=$("$(dirname "$0")/pick-runner.sh" issue "$ISSUE")
echo "runner=$runner" >> "$GITHUB_OUTPUT"
echo "Runner: $runner" | tee -a "$GITHUB_STEP_SUMMARY"
# Visible while the agent works: the label (in lists, searches, and on hover in a
# parent's sub-issue list) and a comment linking the live run.
gh issue edit "$ISSUE" --repo "$REPO" --add-label agent-working >/dev/null
# The owner answered an issue the restart job left at the partial-PR cap by adding
# ready-for-agent again: it no longer waits on them.
if [[ "$labels" == *",needs-owner,"* ]]; then
  gh issue edit "$ISSUE" --repo "$REPO" --remove-label needs-owner >/dev/null
fi
gh issue comment "$ISSUE" --repo "$REPO" --body "Agent started: $RUN_URL" >/dev/null
