#!/usr/bin/env bash
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
python3 -I "$here/agent-settings.py" check --repo "$REPO" --ci .github/workflows/ci.yml --vars-json "$VARS" \
  | tee -a "$GITHUB_STEP_SUMMARY"
