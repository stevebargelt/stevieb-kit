#!/usr/bin/env bash
# agent-gate.sh — agent.yml's gate: is this issue ready for the agent? Open, labelled
# ready-for-agent, not ready-for-human, no open blocker (dependencies.sh open-blockers), and no
# open pull request already closing it. When it is, picks the runner (pick-runner.sh), labels the
# issue agent-working and comments the run's link.
#
#   .github/agent-runner/agent-gate.sh
#
# Environment: REPO, ISSUE, RUN_URL, DEFAULT_BRANCH, ATTEMPT, GITHUB_OUTPUT, GITHUB_STEP_SUMMARY,
# pick-runner.sh's. Writes issue=, ready= and runner= to $GITHUB_OUTPUT. Exits 1 when ISSUE is not
# a number or its blockers could not be read on the last try, else 0.
# Installed by the Kit's runners/github-actions/bin/install-agent-action; change it there.

set -euo pipefail

[[ "${ISSUE:-}" =~ ^[0-9]+$ ]] || { echo "::error::issue must be a number"; exit 1; }
echo "issue=$ISSUE" >> "$GITHUB_OUTPUT"
attempt="${ATTEMPT:-1}" max="${MAX_ATTEMPTS:-3}"
[[ "$attempt" =~ ^[0-9]+$ ]] || attempt=1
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

open_blockers_or_fail_within_deadline() {
  local pid watcher rc=0
  set -m
  "$(dirname "$0")/dependencies.sh" open-blockers "$ISSUE" & pid=$!
  set +m
  ( sleep "${DEPENDENCIES_DEADLINE:-300}" >/dev/null 2>&1; kill -TERM -- "-$pid" 2>/dev/null \
      && echo "agent-gate.sh: the blockers were not all read within ${DEPENDENCIES_DEADLINE:-300}s" >&2 ) >/dev/null & watcher=$!
  wait "$pid" || rc=$?
  kill "$watcher" 2>/dev/null || true
  wait "$watcher" 2>/dev/null || true
  return "$rc"
}

open=$(open_blockers_or_fail_within_deadline) || {
  now=$(date -u '+%Y-%m-%d %H:%M UTC')
  last="on the last of $max tries"
  if (( attempt < max )); then
    if gh workflow run agent.yml --repo "$REPO" --ref "$DEFAULT_BRANCH" -f issue="$ISSUE" -f attempt="$((attempt + 1))"; then
      gh issue comment "$ISSUE" --repo "$REPO" --body "The agent did not start: this issue's blockers could not be read at $now (try $attempt of $max, $RUN_URL). It tries again by itself in a few minutes." >/dev/null
      skip "its blockers could not be read (the log says which read failed): try $((attempt + 1)) of $max started"
    fi
    last="on try $attempt of $max, and try $((attempt + 1)) could not be started"
  fi
  gh issue edit "$ISSUE" --repo "$REPO" --remove-label ready-for-agent --add-label ready-for-human >/dev/null
  gh issue comment "$ISSUE" --repo "$REPO" --body "The agent did not start: this issue's blockers could not be read at $now, $last ($RUN_URL says which read failed). It is now ready-for-human. When GitHub answers again, take ready-for-human off and add ready-for-agent to start it." >/dev/null
  echo "Not starting #$ISSUE: its blockers could not be read $last: now ready-for-human" | tee -a "$GITHUB_STEP_SUMMARY"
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
