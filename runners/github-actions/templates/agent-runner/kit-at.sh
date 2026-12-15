#!/usr/bin/env bash
set -euo pipefail

kit="$RUNNER_TEMP/kit"
sha="$(git -C "$kit" rev-parse HEAD)"
baseline="$kit/runners/github-actions/coding-standards.md"
blob="$(git -C "$kit" rev-parse "HEAD:runners/github-actions/coding-standards.md")"
echo "Kit scripts: ${KIT_REPOSITORY:-the Kit}@$sha ($kit/runners/github-actions/templates/agent-runner)"
echo "Kit baseline coding standards: $baseline (blob $blob at $sha)"
echo "Kit: ${KIT_REPOSITORY:-the Kit}@$sha" >> "${GITHUB_STEP_SUMMARY:-/dev/null}"
