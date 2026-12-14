#!/usr/bin/env bash
# review-rules.sh — puts the review's rules in RUNNER_TEMP, each from the base branch, never
# from the pull request's branch: the hold rules (holds.py), the coding standards the reviewer
# applies (RUNNER_TEMP/rules/) and the review's own scripts (review-*.sh).
#
#   bash "$RUNNER_TEMP/review-rules.sh"        in the pull request's checkout, with BASE set
#
# Where the base has no holds.py, the branch's copy is never used in its place: the hold rules
# cannot run, and that holds (review-hold.sh). A review script the base lacks fails this step, so
# Claude never runs and the run says the pull request was not reviewed.
#
# agent-review.yml runs the base branch's copy, which review-rules.sh puts in RUNNER_TEMP, so a
# pull request cannot change the script that reviews it. Installed beside the other runner
# scripts by the Kit's runners/github-actions/bin/install-agent-action; change the template there.
# Tested by the Kit's runners/github-actions/bin/test-holds.

set -euo pipefail
git fetch -q origin "$BASE"
mkdir -p "$RUNNER_TEMP/rules"
git show "origin/$BASE:.github/agent-runner/holds.py" > "$RUNNER_TEMP/holds.py" 2>/dev/null \
  || rm -f "$RUNNER_TEMP/holds.py"
for f in docs/agents/coding-standards.md CODING_STANDARDS.md; do
  git show "origin/$BASE:$f" > "$RUNNER_TEMP/rules/${f##*/}" 2>/dev/null || rm -f "$RUNNER_TEMP/rules/${f##*/}"
done
# The review's own scripts. Every one must come from the base branch: one it lacks fails here.
for s in review-base-docs.sh review-hold.sh review-start.sh review-fixes.sh review-skill.sh review-result.sh review-enforce.sh; do
  git show "origin/$BASE:.github/agent-runner/$s" > "$RUNNER_TEMP/$s"
done
