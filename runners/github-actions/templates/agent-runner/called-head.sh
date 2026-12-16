#!/usr/bin/env bash
set -euo pipefail

[[ "$(cat "$RUNNER_TEMP/first-review-clean" 2>/dev/null || true)" != clean ]] || echo "first=clean" >> "$GITHUB_OUTPUT"
echo "head=$(git rev-parse HEAD 2>/dev/null || true)" >> "$GITHUB_OUTPUT"
