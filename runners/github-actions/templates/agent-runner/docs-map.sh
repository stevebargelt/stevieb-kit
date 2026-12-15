#!/usr/bin/env bash
set -euo pipefail

if [[ -f docs/doc-map.md ]]; then
  echo "present=true" >> "$GITHUB_OUTPUT"
else
  echo "No docs/doc-map.md: run /create-doc-map first." | tee -a "${GITHUB_STEP_SUMMARY:-/dev/null}"
fi
