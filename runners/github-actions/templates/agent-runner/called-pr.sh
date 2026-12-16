#!/usr/bin/env bash
set -euo pipefail

[[ "${PR:-}" =~ ^[0-9]+$ ]] || { echo "::error::pr must be a number"; exit 1; }
gh pr view "$PR" --repo "$REPO" --json headRefName,isDraft,state \
  --jq '"branch=\(.headRefName)\ndraft=\(.isDraft)\nstate=\(.state)"' >> "$GITHUB_OUTPUT"
