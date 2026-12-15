#!/usr/bin/env bash
set -euo pipefail

open=$(gh issue list -R "$GITHUB_REPOSITORY" --state open --label source:architecture-review --limit 10 --json number --jq length)
echo "Open architecture-review proposals: $open (counted up to 10)" | tee -a "$GITHUB_STEP_SUMMARY"
if (( open < 10 )); then echo "proceed=true" >> "$GITHUB_OUTPUT"; fi
