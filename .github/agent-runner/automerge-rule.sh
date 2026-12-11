#!/usr/bin/env bash
# automerge-rule.sh — which rule decides whether a clean review may turn on auto-merge, and
# whether it holds (the Kit's issue #107: auto-merge follows the app's Verification setup).
#
#   automerge-rule.sh
#
# Run from the pull request's checkout, with REPO (owner/name), BASE (the base branch) and
# AUTOMERGE (the repository variable AGENT_AUTOMERGE) in the environment. Prints two lines:
#   1. the rule that decided, for the review's summary: "old rule: ..." or "Verification setup: ..."
#   2. why auto-merge must wait, or an empty line when it may go ahead.
#
# The Verification setup is the app's verify skill (.claude/skills/verify-*/) and its Doctor,
# run in the runner by the agent-verify-doctor.yml workflow on BASE. The rule:
#   - Until that Doctor has passed once, the old rule decides: AGENT_AUTOMERGE=true merges.
#   - From its first pass on, AGENT_AUTOMERGE is ignored. A pull request merges only when a
#     verify skill exists, and the latest finished Doctor run passed and started no earlier than
#     the last commit that changed the skill. Otherwise it holds, naming the missing setup.
# Times come as epoch seconds from git and jq, which behave the same on Linux and macOS.

set -euo pipefail

doctor_wf=agent-verify-doctor.yml
runs=$(gh run list --repo "$REPO" --workflow "$doctor_wf" --branch "$BASE" --limit 50 \
  --json status,conclusion,createdAt 2>/dev/null || echo '[]')
[[ "$runs" == \[* ]] || runs='[]'
ever=$(jq '[.[] | select(.conclusion == "success")] | length > 0' <<<"$runs")

if [[ "$ever" != true ]]; then
  echo "old rule: the Verification setup's Doctor ($doctor_wf) has never passed here, so AGENT_AUTOMERGE decides"
  if [[ "${AUTOMERGE:-}" == true ]]; then echo ""; else echo "this repository has not opted in to auto-merge"; fi
  exit 0
fi

echo "Verification setup: its Doctor has passed here before, so AGENT_AUTOMERGE is ignored"
skills=$(find .claude/skills -mindepth 1 -maxdepth 1 -type d -name 'verify-*' 2>/dev/null | sort || true)
if [[ -z "$skills" ]]; then
  echo "the repository has no verify skill (.claude/skills/verify-*/), so its Verification setup is missing"
  exit 0
fi
latest=$(jq -c '[.[] | select(.status == "completed")] | sort_by(.createdAt) | last // empty' <<<"$runs")
result=none; [[ -z "$latest" ]] || result=$(jq -r '.conclusion // "none"' <<<"$latest")
if [[ "$result" != success ]]; then
  echo "the latest Doctor run of the verify skill ($doctor_wf) did not pass ($result), so its Verification setup is broken"
  exit 0
fi
# shellcheck disable=SC2086 # one path per skill
changed=$(git log -1 --format=%ct HEAD -- $skills 2>/dev/null || true)
ran=$(jq -r '.createdAt | fromdateiso8601' <<<"$latest")
if [[ -n "$changed" ]] && (( ran < changed )); then
  echo "the verify skill changed after its last passing Doctor run ($doctor_wf), so that pass is stale"
  exit 0
fi
echo ""
